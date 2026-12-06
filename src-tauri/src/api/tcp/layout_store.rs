use super::{
    INVALID, LIMIT, Result,
    layout::{self, Layout},
};
use crate::api::{commands::with_collections, files, registered};
use crate::failure::disk;
use serde::Serialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};
use tauri::AppHandle;

fn directory(root: &Path, create: bool) -> Result<PathBuf> {
    let dir = root.join("layouts");
    if create {
        match fs::create_dir(&dir) {
            Ok(()) => (),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => (),
            Err(e) => return Err(disk(e)),
        }
    }
    match fs::symlink_metadata(&dir) {
        Ok(m) if !m.is_dir() || files::is_link(&m) => Err(files::INVALID_TARGET.into()),
        Err(e) if e.kind() != ErrorKind::NotFound => Err(disk(e)),
        _ => Ok(dir),
    }
}
fn file(root: &Path, name: &str, create: bool) -> Result<PathBuf> {
    files::validate_name(name)?;
    let file = format!("{name}.layout.json");
    files::validate_name(&file)?;
    Ok(directory(root, create)?.join(file))
}
#[derive(Serialize)]
pub struct Entry {
    pub name: String,
    pub fields: Layout,
    pub revision: String,
}
pub fn load(root: &Path, name: &str) -> Result<Entry> {
    let bytes = files::metadata_prefix(&file(root, name, false)?)?;
    let doc = files::decode_json(&bytes)?;
    let fields: Layout = serde_json::from_value(doc["fields"].clone()).map_err(|_| INVALID)?;
    layout::validate(&fields, 0, &mut 512)?;
    Ok(Entry {
        name: name.into(),
        fields,
        revision: format!("{:x}", Sha256::digest(bytes)),
    })
}
#[tauri::command]
pub async fn api_tcp_layouts(app: AppHandle, root: String) -> Result<Vec<Entry>> {
    with_collections(app, move |s| {
        let root = registered(s, &root)?;
        let entries = match fs::read_dir(directory(&root, false)?) {
            Ok(items) => items,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(vec![]),
            Err(e) => return Err(disk(e)),
        };
        let mut result = Vec::new();
        for entry in entries {
            let name = entry.map_err(disk)?.file_name();
            if let Some(name) = name.to_str().and_then(|n| n.strip_suffix(".layout.json")) {
                if result.len() >= 128 {
                    return Err(LIMIT.into());
                }
                result.push(load(&root, name)?);
            }
        }
        result.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(result)
    })
    .await
}
#[tauri::command]
pub async fn api_tcp_layout_save(
    app: AppHandle,
    root: String,
    name: String,
    fields: Layout,
    revision: Option<String>,
) -> Result<()> {
    with_collections(app, move |s| {
        let root = registered(s, &root)?;
        layout::validate(&fields, 0, &mut 512)?;
        if let Some(expected) = &revision
            && *expected != load(&root, &name)?.revision
        {
            return Err(crate::ui_text::MessageKey::NATIVE_API_COLLECTION_FILE_CONFLICT.into());
        }
        let doc = json!({"format":1,"fields":fields});
        files::write_json(&file(&root, &name, true)?, &doc, revision.is_some())
    })
    .await
}

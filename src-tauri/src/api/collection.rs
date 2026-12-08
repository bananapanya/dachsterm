//! Disk is authoritative. Each scan reads the manifest and item files again, including seq.
use super::{
    files::{self, INVALID_METADATA, INVALID_TARGET, read_json, resolve},
    model::{CollectionTree, ItemKind, TreeItem},
};
use crate::{failure::disk, storage::Result, ui_text::MessageKey as Msg};
use serde_json::json;
use std::{fs, io::ErrorKind, path::Path};
use uuid::Uuid;

pub(super) use super::files::canonical_root;
const TREE_LIMIT: Msg = Msg::NATIVE_API_COLLECTION_TREE_LIMIT;
pub(super) const MAX_DEPTH: usize = 64;
pub(super) const MAX_ENTRIES: usize = 20_000;

#[cfg(test)]
#[path = "collection_tests.rs"]
mod tests;

pub(super) fn create(root: &Path, name: &str) -> Result<()> {
    let name = display_name(name.trim())?;
    let marker = resolve(root, "")?.join("collection.json");
    files::write_json(
        &marker,
        &json!({ "format": 1, "id": Uuid::new_v4().to_string(), "name": name }),
        false,
    )
}

fn display_name(value: &str) -> Result<&str> {
    if value.trim().is_empty() || value.len() > 1024 || value.chars().any(char::is_control) {
        Err(INVALID_METADATA.into())
    } else {
        Ok(value)
    }
}

pub(super) fn rename(root: &Path, name: &str) -> Result<()> {
    let name = display_name(name.trim())?;
    let path = resolve(root, "collection.json")?;
    let mut manifest = read_json(&path)?;
    manifest["name"] = name.into();
    files::write_json(&path, &manifest, true)
}

pub(super) fn identity(root: &Path) -> Result<(String, String)> {
    let manifest = read_json(&resolve(root, "collection.json")?)?;
    let id = manifest["id"]
        .as_str()
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or(INVALID_METADATA)?;
    let name = display_name(manifest["name"].as_str().ok_or(INVALID_METADATA)?)?;
    Ok((id.to_string(), name.to_owned()))
}

pub(super) fn tree(root: &Path) -> Result<CollectionTree> {
    let (id, name) = identity(root)?;
    let items = scan(root, "", Some(0), &mut 0)?;
    Ok(CollectionTree { id, name, items })
}

pub(super) fn children(root: &Path, relative: &str) -> Result<Vec<TreeItem>> {
    let dir = resolve(root, relative)?;
    scan(&dir, relative, None, &mut 0)
}

/// None reads just the immediate siblings for mutations; a tree view descends into folders.
fn scan(
    dir: &Path,
    relative: &str,
    depth: Option<usize>,
    visited: &mut usize,
) -> Result<Vec<TreeItem>> {
    if depth.is_some_and(|n| n > MAX_DEPTH) {
        return Err(TREE_LIMIT.into());
    }
    let mut result = Vec::new();
    for entry in fs::read_dir(dir).map_err(disk)? {
        let entry = entry.map_err(disk)?;
        let Ok(filename) = entry.file_name().into_string() else {
            continue;
        };
        if filename.starts_with('.')
            || (relative.is_empty() && files::reserved_root_name(&filename))
        {
            continue;
        }
        let path = entry.path();
        let meta = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            // Moved or deleted since the folder was listed, by the user's editor or Git. A test
            // cannot place itself between the two reads.
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(disk(e)),
        };
        let linked = files::is_link(&meta);
        let kind = if meta.is_dir() && !linked {
            if files::nested_collection(&path)? {
                continue;
            }
            ItemKind::Folder
        } else if filename.ends_with(".req.json") {
            ItemKind::Request
        } else {
            continue;
        };
        *visited += 1;
        if *visited > MAX_ENTRIES {
            return Err(TREE_LIMIT.into());
        }
        let relative_path = if relative.is_empty() {
            filename.clone()
        } else {
            format!("{relative}/{filename}")
        };
        let default_name = match kind {
            ItemKind::Folder => &filename,
            ItemKind::Request => filename.strip_suffix(".req.json").unwrap_or(&filename),
        };
        let mut item = TreeItem {
            path: relative_path,
            name: default_name.to_owned(),
            kind,
            seq: 0,
            spec_removed: false,
            method: None,
            error: None,
            children: Vec::new(),
        };
        let status = files::validate_name(&filename).and_then(|()| load_item(&path, &mut item));
        if let Err(e) = status {
            item.error = Some(e);
        } else if kind == ItemKind::Folder
            && let Some(level) = depth
        {
            match scan(&path, &item.path, Some(level + 1), visited) {
                Ok(items) => item.children = items,
                Err(e) if *visited > MAX_ENTRIES => return Err(e),
                Err(e) => item.error = Some(e),
            }
        }
        result.push(item);
    }
    result.sort_by(|a, b| a.seq.cmp(&b.seq).then_with(|| a.path.cmp(&b.path)));
    Ok(result)
}

fn load_item(path: &Path, item: &mut TreeItem) -> Result<()> {
    let data = match item.kind {
        ItemKind::Request => read_json(path)?,
        ItemKind::Folder => {
            let metadata = path.join("folder.json");
            match fs::symlink_metadata(&metadata) {
                Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
                Err(e) => return Err(disk(e)),
                Ok(_) => read_json(&metadata)?,
            }
        }
    };
    if let Some(seq) = data.get("seq") {
        item.seq = seq.as_i64().ok_or(INVALID_METADATA)?;
    } else if item.kind == ItemKind::Request {
        return Err(INVALID_METADATA.into());
    }
    if let Some(name) = data.get("name") {
        item.name = display_name(name.as_str().ok_or(INVALID_METADATA)?)?.to_owned();
    } else if item.kind == ItemKind::Request {
        return Err(INVALID_METADATA.into());
    }
    if item.kind == ItemKind::Request {
        let method = data["method"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 64)
            .ok_or(INVALID_METADATA)?;
        data["url"].as_str().ok_or(INVALID_METADATA)?;
        files::body_path(path, &data)?;
        item.method = Some(method.to_owned());
        item.spec_removed = data["specRemoved"] == true;
    }
    Ok(())
}

/// A preview can still be opened for malformed JSON and unsupported format versions.
pub(super) fn raw(root: &Path, relative: &str) -> Result<String> {
    let path = resolve(root, relative)?;
    let path = match relative {
        "" | "collection.json" => resolve(root, "collection.json")?,
        _ if path.is_dir() => path.join("folder.json"),
        _ if relative.ends_with(".req.json") => path,
        _ => return Err(INVALID_TARGET.into()),
    };
    files::preview(&path)
}

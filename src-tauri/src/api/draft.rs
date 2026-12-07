//! Unsaved requests use collection settings when opened from a collection. Outside a
//! collection, a private manifest gives the HTTP client its own cookie and variable scope.
use super::{
    collection, commands::with_collections, files, model::ItemKind, mutations, registered, request,
};
use crate::{AppState, failure::disk, storage::Result};
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};
use tauri::AppHandle;

// Hold the collection semaphore while allocating and publishing the file. Two windows
// saving equal draft names therefore get distinct files, including on case-sensitive disks.
fn available_name(root: &Path, parent: &str, name: &str) -> Result<String> {
    files::validate_name(name)?;
    let dir = files::resolve(root, parent)?;
    let normalizer = icu_normalizer::ComposingNormalizerBorrowed::new_nfc();
    let folded = |value: &str| normalizer.normalize(value).to_lowercase();
    let mut occupied = HashSet::new();
    for entry in fs::read_dir(dir).map_err(disk)? {
        let leaf = entry.map_err(disk)?.file_name();
        occupied.insert(folded(&leaf.to_string_lossy()));
    }
    let mut candidate = name.to_owned();
    for index in 2.. {
        if !occupied.contains(&folded(&format!("{candidate}.req.json"))) {
            break;
        }
        candidate = format!("{name} ({index})");
    }
    Ok(candidate)
}

pub(super) fn root(state: &AppState, selected: &str) -> Result<PathBuf> {
    if !selected.is_empty() {
        return registered(&state.store, selected);
    }
    let dir = state.directory.join("api-drafts");
    fs::create_dir_all(&dir).map_err(disk)?;
    let dir = files::canonical_root(&dir)?;
    match fs::symlink_metadata(dir.join("collection.json")) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => collection::create(&dir, "Drafts")?,
        Err(e) => return Err(disk(e)),
        Ok(_) => (),
    }
    Ok(dir)
}

// Build sidecars and validate the complete document in a private staging directory.
// Publish with the same no-clobber copy used by the collection tree.
#[tauri::command]
pub async fn api_request_create(
    app: AppHandle,
    root: String,
    name: String,
    document: Value,
    parent: Option<String>,
    unique_name: Option<bool>,
) -> Result<String> {
    with_collections(app, move |store| {
        let root = registered(store, &root)?;
        let parent = parent.unwrap_or_default();
        let available = available_name(&root, &parent, &name)?;
        if !unique_name.unwrap_or(false) && available != name {
            return Err(crate::ui_text::MessageKey::NATIVE_API_COLLECTION_FILE_CONFLICT.into());
        }
        let name = available;
        let dir = tempfile::Builder::new()
            .prefix(".draft-")
            .tempdir_in(&root)
            .map_err(disk)?;
        let stage = files::canonical_root(dir.path())?;
        let manifest = files::read_json(&files::resolve(&root, "collection.json")?)?;
        files::write_json(&stage.join("collection.json"), &manifest, false)?;
        let path = format!("{name}.req.json");
        mutations::apply(
            &stage,
            &stage,
            mutations::TreeAction::Create {
                parent: String::new(),
                item_kind: ItemKind::Request,
                name,
            },
        )?;
        let before = request::read(&stage, &path)?;
        request::save(&stage, &path, document, &before.revision)?;
        let relative = if parent.is_empty() {
            path.clone()
        } else {
            format!("{parent}/{path}")
        };
        mutations::apply(
            &stage,
            &root,
            mutations::TreeAction::Move {
                path,
                parent,
                before: None,
            },
        )?;
        Ok(relative)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allocates_portable_names_using_actual_directory_entries() {
        let tmp = tempfile::tempdir().unwrap();
        let root = files::canonical_root(tmp.path()).unwrap();
        let folder = root.join("reports");
        fs::create_dir(&folder).unwrap();
        for file in ["CAFE\u{301}.req.json", "Café (2).req.json"] {
            fs::write(folder.join(file), b"unrelated content").unwrap();
        }
        assert_eq!(
            available_name(&root, "reports", "Café").unwrap(),
            "Café (3)"
        );
        assert_eq!(available_name(&root, "", "Café").unwrap(), "Café");
        assert!(available_name(&root, "../reports", "Café").is_err());
        assert!(available_name(&root, "reports", "AUX").is_err());
    }
}

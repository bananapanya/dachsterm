//! Unsaved requests use collection settings when opened from a collection. Outside a
//! collection, a private manifest gives the HTTP client its own cookie and variable scope.
use super::{
    collection, commands::with_collections, files, model::ItemKind, mutations, registered, request,
};
use crate::{AppState, failure::disk, storage::Result};
use serde_json::Value;
use std::{fs, path::PathBuf};
use tauri::AppHandle;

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
) -> Result<String> {
    with_collections(app, move |store| {
        let root = registered(store, &root)?;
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
        let parent = parent.unwrap_or_default();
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

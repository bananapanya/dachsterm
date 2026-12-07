mod checks;
mod collection;
pub(crate) mod commands;
pub(crate) mod draft;
pub(crate) mod env;
pub(crate) mod exchange;
pub(crate) mod exchange_io;
pub(crate) mod execution;
mod extraction;
mod files;
mod history;
pub(crate) mod http;
pub(crate) mod load;
pub(crate) mod load_records;
pub(crate) mod mock;
mod model;
mod mutations;
mod names;
mod request;
pub(crate) mod runner;
pub(crate) mod runtime;
pub(crate) mod server_measure;
pub(super) mod soap;
pub(crate) mod tcp;
mod vars;

use crate::{
    storage::{Result, Store},
    ui_text::MessageKey as Msg,
};
use std::path::{Path, PathBuf};

fn path_text(path: &Path) -> Result<&str> {
    path.to_str()
        .ok_or_else(|| Msg::NATIVE_API_ROOT_PATH.into())
}

/// The registry also keeps missing folders so the user can fix their location or close them.
fn registered(store: &Store, path: &str) -> Result<PathBuf> {
    if !store.has_api_collection(path)? {
        return Err(Msg::NATIVE_API_ROOT_NOT_OPEN.into());
    }
    let root = collection::canonical_root(Path::new(path))?;
    if root != Path::new(path) {
        return Err(Msg::NATIVE_API_ROOT_PATH.into());
    }
    Ok(root)
}

fn register(store: &Store, path: &str, name: Option<&str>) -> Result<String> {
    let root = collection::canonical_root(Path::new(path))?;
    let canonical = path_text(&root)?;
    if let Some(name) = name {
        collection::create(&root, name)?;
    } else {
        // A malformed manifest still belongs in the sidebar so its source can be inspected.
        let marker = std::fs::symlink_metadata(root.join("collection.json")).map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                Msg::NATIVE_API_ROOT_NO_MANIFEST.to_string()
            } else {
                crate::failure::disk(error)
            }
        })?;
        if !marker.is_file() || files::is_link(&marker) {
            return Err(Msg::NATIVE_API_ROOT_NO_MANIFEST.into());
        }
    }
    store.register_api_collection(canonical)?;
    Ok(canonical.to_owned())
}

fn apply(
    store: &Store,
    path: &str,
    destination: Option<&str>,
    action: mutations::TreeAction,
) -> Result<()> {
    let root = registered(store, path)?;
    collection::identity(&root)?;
    let dest = match destination {
        Some(other) if other != path => {
            let dir = registered(store, other)?;
            collection::identity(&dir)?;
            dir
        }
        _ => root.clone(),
    };
    mutations::apply(&root, &dest, action)
}

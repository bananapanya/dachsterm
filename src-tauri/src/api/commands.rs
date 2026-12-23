use super::{
    apply, collection, model::CollectionTree, mutations::TreeAction, path_text, register,
    registered,
};
use crate::{
    blocking::blocking,
    storage::{Result, Store},
    ui_text::MessageKey as Msg,
};
use tauri::{AppHandle, Manager};
use tokio::sync::Semaphore;

// A read must see a finished tree edit, including edits that move a body sidecar.
// Wait on the async side so queued calls don't occupy the blocking thread pool.
static ACCESS: Semaphore = Semaphore::const_new(1);

pub(super) async fn with_collections<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Store) -> Result<T> + Send + 'static,
) -> Result<T> {
    with_collection_state(app, move |state| work(&state.store)).await
}

pub(super) async fn with_collection_state<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&crate::AppState) -> Result<T> + Send + 'static,
) -> Result<T> {
    let permit = ACCESS
        .acquire()
        .await
        .map_err(|_| Msg::NATIVE_BLOCKING_THE_WORK_STOPPED_BEFORE_IT.text())?;
    blocking(app, move |state| {
        let _permit = permit;
        work(state)
    })
    .await
}

#[tauri::command]
pub async fn api_collection_pick(purpose: Option<String>) -> Result<Option<String>> {
    let title = match purpose.as_deref() {
        Some("parent") => Msg::NATIVE_API_ROOT_PICK_PARENT,
        _ => Msg::NATIVE_API_ROOT_PICK,
    };
    rfd::AsyncFileDialog::new()
        .set_title(title.text())
        .pick_folder()
        .await
        .map(|entry| path_text(entry.path()).map(str::to_owned))
        .transpose()
}

#[tauri::command]
pub async fn api_collection_list(app: AppHandle) -> Result<Vec<String>> {
    with_collections(app, Store::api_collection_paths).await
}

pub(super) fn collection_parent(
    state: &crate::AppState,
    parent: Option<&str>,
) -> Result<std::path::PathBuf> {
    if let Some(path) = parent {
        return collection::canonical_root(std::path::Path::new(path));
    }
    let dir = state.directory.join("api-collections");
    std::fs::create_dir_all(&dir).map_err(crate::failure::disk)?;
    collection::canonical_root(&dir)
}

#[tauri::command]
pub async fn api_collection_new(
    app: AppHandle,
    name: String,
    parent: Option<String>,
    reuse_managed: Option<bool>,
    unique_name: Option<bool>,
) -> Result<String> {
    with_collection_state(app, move |state| {
        let name = name.trim();
        super::files::validate_name(name)?;
        let reuse = reuse_managed.unwrap_or(false) && parent.is_none();
        let parent = collection_parent(state, parent.as_deref())?;
        for ancestor in parent.ancestors() {
            if super::files::nested_collection(ancestor)? {
                return Err(super::files::INVALID_TARGET.into());
            }
        }
        let name = if unique_name.unwrap_or(false) {
            let open = state.store.api_collection_paths()?;
            let aliases = open.iter().filter_map(|root| {
                let root = std::path::Path::new(root);
                (root.parent() == Some(parent.as_path()))
                    .then(|| collection::identity(root).ok())
                    .flatten()
                    .map(|(_, label)| label)
            });
            super::names::available_with_names(&parent, name, "", aliases)?
        } else {
            name.to_owned()
        };
        let root = parent.join(&name);
        if reuse && root.try_exists().map_err(crate::failure::disk)? {
            let checked = collection::canonical_root(&root)?;
            collection::identity(&checked)?;
            return register(&state.store, path_text(&checked)?);
        }
        let staging = tempfile::Builder::new()
            .prefix(".collection-")
            .tempdir_in(&parent)
            .map_err(crate::failure::disk)?;
        collection::create(staging.path(), &name)?;
        super::mutations::rename_new(staging.path(), &root)?;
        register(&state.store, path_text(&root)?)
    })
    .await
}

#[tauri::command]
pub async fn api_collection_open(app: AppHandle, root: String) -> Result<String> {
    with_collections(app, move |store| register(store, &root)).await
}

#[tauri::command]
pub async fn api_collection_close(app: AppHandle, root: String) -> Result<()> {
    let closed = root.clone();
    with_collections(app.clone(), move |store| store.forget_api_collection(&root)).await?;
    // The Mock list shows open collections only, so a listener left running could not be stopped.
    let runtime = &app.state::<crate::AppState>().api_runtime;
    runtime.mocks.stop_collection(&closed);
    runtime.tcp.close_collection(&closed);
    Ok(())
}

#[tauri::command]
pub async fn api_collection_reveal(app: AppHandle, root: String) -> Result<()> {
    blocking(app, move |state| {
        crate::desktop_files::show_in_file_manager(&registered(&state.store, &root)?)
    })
    .await
}

#[tauri::command]
pub async fn api_tree(app: AppHandle, root: String) -> Result<CollectionTree> {
    with_collections(app, move |store| {
        collection::tree(&registered(store, &root)?)
    })
    .await
}

#[tauri::command]
pub async fn api_item_read(app: AppHandle, root: String, path: String) -> Result<String> {
    with_collections(app, move |store| {
        collection::raw(&registered(store, &root)?, &path)
    })
    .await
}

#[tauri::command]
pub async fn api_tree_apply(
    app: AppHandle,
    root: String,
    destination_root: Option<String>,
    mut action: TreeAction,
    unique_name: Option<bool>,
) -> Result<Option<String>> {
    with_collections(app, move |store| {
        let name = if unique_name.unwrap_or(false) {
            Some(action.allocate_name(&registered(store, &root)?)?)
        } else {
            None
        };
        apply(store, &root, destination_root.as_deref(), action)?;
        Ok(name)
    })
    .await
}

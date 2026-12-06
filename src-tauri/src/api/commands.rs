use super::{
    apply, collection, model::CollectionTree, mutations::TreeAction, path_text, register,
    registered,
};
use crate::{
    blocking::blocking,
    storage::{Result, Store},
    ui_text::MessageKey as Msg,
};
use tauri::AppHandle;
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
pub async fn api_collection_pick() -> Result<Option<String>> {
    rfd::AsyncFileDialog::new()
        .set_title(Msg::NATIVE_API_ROOT_PICK.text())
        .pick_folder()
        .await
        .map(|entry| path_text(entry.path()).map(str::to_owned))
        .transpose()
}

#[tauri::command]
pub async fn api_collection_list(app: AppHandle) -> Result<Vec<String>> {
    with_collections(app, Store::api_collection_paths).await
}

#[tauri::command]
pub async fn api_collection_create(app: AppHandle, root: String, name: String) -> Result<String> {
    with_collections(app, move |store| register(store, &root, Some(&name))).await
}

#[tauri::command]
pub async fn api_collection_open(app: AppHandle, root: String) -> Result<String> {
    with_collections(app, move |store| register(store, &root, None)).await
}

#[tauri::command]
pub async fn api_collection_close(app: AppHandle, root: String) -> Result<()> {
    with_collections(app, move |store| store.forget_api_collection(&root)).await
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
    action: TreeAction,
) -> Result<()> {
    with_collections(app, move |store| {
        apply(store, &root, destination_root.as_deref(), action)
    })
    .await
}

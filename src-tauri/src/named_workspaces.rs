//! Commands for named workspaces (IX.9). The format, its checks and the table live in
//! `storage::named_workspaces`; these only move the work off the main thread and serialize changes.
use crate::{
    AppState,
    storage::{
        Result,
        named_workspaces::{Entry, Workspace, parse},
    },
    ui_text::MessageKey as Msg,
};
use tauri::{AppHandle, Manager};
use tokio::task::spawn_blocking;

const FAILED: Msg = Msg::NATIVE_NAMED_WORKSPACES_FAILED;

#[tauri::command]
pub async fn named_workspace_list(app: AppHandle) -> Result<Vec<Entry>> {
    spawn_blocking(move || app.state::<AppState>().store.named_workspaces())
        .await
        .map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn named_workspace_get(app: AppHandle, id: String) -> Result<Workspace> {
    spawn_blocking(move || app.state::<AppState>().store.named_workspace(&id))
        .await
        .map_err(|_| FAILED.to_string())?
}

/// Creates one when `id` is null, or replaces that one's name and data.
#[tauri::command]
pub async fn named_workspace_save(
    app: AppHandle,
    id: Option<String>,
    name: String,
    data: serde_json::Value,
) -> Result<Entry> {
    let data = parse(data)?;
    spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _guard = state.mutation.lock().unwrap();
        state
            .store
            .save_named_workspace(id.as_deref(), &name, &data)
    })
    .await
    .map_err(|_| FAILED.to_string())?
}

#[tauri::command]
pub async fn named_workspace_delete(app: AppHandle, id: String) -> Result<()> {
    spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _guard = state.mutation.lock().unwrap();
        state.store.delete_named_workspace(&id)
    })
    .await
    .map_err(|_| FAILED.to_string())?
}

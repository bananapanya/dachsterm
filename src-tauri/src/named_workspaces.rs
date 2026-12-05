//! Commands for named workspaces (IX.9) and the last work (AW.12). The format, its checks and the
//! tables live in `storage::named_workspaces` and `storage::last_work`; these only move the work off
//! the main thread and serialize changes.
use crate::{
    AppState,
    storage::{
        Result,
        last_work::LastWork,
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

/// The last work (AW.12) belongs to the main window: the independent windows' tabs reach it through
/// the main window, so two windows never write over each other.
fn main_window(window: &tauri::WebviewWindow) -> Result<()> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(Msg::NATIVE_WINDOWS_INVALID_WINDOW.into())
    }
}

/// The last work and how many starts began opening it since it was written, or null.
#[tauri::command]
pub async fn last_work_get(window: tauri::WebviewWindow) -> Result<Option<LastWork>> {
    main_window(&window)?;
    let app = window.app_handle().clone();
    spawn_blocking(move || app.state::<AppState>().store.last_work())
        .await
        .map_err(|_| FAILED.to_string())?
}

/// Called right before a start opens the last work, so one that never finishes is counted.
#[tauri::command]
pub async fn last_work_mark(window: tauri::WebviewWindow) -> Result<()> {
    main_window(&window)?;
    let app = window.app_handle().clone();
    spawn_blocking(move || {
        let state = app.state::<AppState>();
        let _guard = state.mutation.lock().unwrap();
        state.store.mark_last_work_try()
    })
    .await
    .map_err(|_| FAILED.to_string())?
}

/// Replaces the last work, or forgets it for null. Once the app is quitting nothing is written:
/// its tabs are being closed by the app, not by the user, and the last write before that stays.
#[tauri::command]
pub async fn last_work_save(
    window: tauri::WebviewWindow,
    data: Option<serde_json::Value>,
) -> Result<()> {
    main_window(&window)?;
    let data = data.map(parse).transpose()?;
    let app = window.app_handle().clone();
    spawn_blocking(move || {
        let state = app.state::<AppState>();
        if state.closing.load(std::sync::atomic::Ordering::SeqCst) {
            return Ok(());
        }
        let _guard = state.mutation.lock().unwrap();
        state.store.save_last_work(data.as_ref())
    })
    .await
    .map_err(|_| FAILED.to_string())?
}

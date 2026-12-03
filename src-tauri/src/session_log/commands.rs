//! What the window asks of session logging. Starting a log creates its file and the automatic
//! settings live in the database, so those run off the main thread.
use super::{Options, Status};
use crate::{AppState, blocking::blocking, storage::Result, ui_text::MessageKey as Msg};

#[tauri::command]
pub fn log_status(state: tauri::State<AppState>, id: String) -> Status {
    state.connections.logs.status(&id)
}
#[tauri::command]
pub async fn log_pick() -> Option<String> {
    rfd::AsyncFileDialog::new()
        .set_title(Msg::NATIVE_SESSION_LOG_SESSION_LOG_STORAGE_FOLDER.text())
        .pick_folder()
        .await
        .map(|f| f.path().to_string_lossy().into())
}
#[tauri::command]
pub async fn log_start(
    app: tauri::AppHandle,
    id: String,
    options: Options,
    masks: Vec<String>,
) -> Result<()> {
    blocking(app, move |state| {
        let name = if let Ok(c) = state.locals.control(&id) {
            if !c.ready() {
                return Err(Msg::NATIVE_SESSION_LOG_TERMINAL_CLOSED.into());
            }
            c.name.clone()
        } else {
            state.connections.terminal_ready(&id)?;
            state.connections.control(&id)?.profile.name.clone()
        };
        state.connections.logs.start(&id, &name, options, masks)
    })
    .await
}
#[tauri::command]
pub fn log_action(state: tauri::State<AppState>, id: String, action: String) -> Result<()> {
    state.connections.logs.action(&id, &action)
}
#[tauri::command]
pub async fn log_auto_get(app: tauri::AppHandle, key: String) -> Result<Option<Options>> {
    blocking(app, move |state| {
        let value = state.store.setting(&format!("log-auto:{key}"))?;
        if value.is_empty() {
            return Ok(None);
        }
        serde_json::from_str(&value)
            .map_err(|_| Msg::NATIVE_SESSION_LOG_FAILED_TO_READ_AUTO_LOG.into())
    })
    .await
}
#[tauri::command]
pub async fn log_auto(app: tauri::AppHandle, key: String, options: Option<Options>) -> Result<()> {
    if key.len() > 300 || !(key.starts_with("ssh:") || key.starts_with("local:")) {
        return Err(Msg::NATIVE_SESSION_LOG_LOG_CONFIGURATION_TARGET_ERROR.into());
    }
    if let Some(o) = &options {
        o.validate()?;
    }
    let value = serde_json::to_string(&options)
        .map_err(|_| Msg::NATIVE_SESSION_LOG_LOG_CONFIGURATION_ERROR.text())?;
    blocking(app, move |state| {
        state.store.set_setting(&format!("log-auto:{key}"), &value)
    })
    .await
}

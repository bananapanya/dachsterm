//! Commands whose work waits on the database, the OS credential store, files or other programs.
//! A sync command runs on the main thread, so while it waits every window stops drawing and
//! answering input. These run the same work on the blocking pool instead.
use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
use tauri::Manager;

/// Runs `work` with the app's state off the main thread and gives back its result.
pub async fn blocking<T: Send + 'static>(
    app: tauri::AppHandle,
    work: impl FnOnce(&AppState) -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(move || work(&app.state::<AppState>()))
        .await
        // Only a panic in `work` ends here; the caller gets an error instead of a hang.
        .map_err(|_| String::from(Msg::NATIVE_BLOCKING_THE_WORK_STOPPED_BEFORE_IT))?
}

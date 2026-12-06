//! The app's run-loop events: remembering the main window size, cleaning up after detached
//! windows, and closing every session before the app exits.
use crate::ui_text::MessageKey as Msg;
use crate::{AppState, chat, desktop_files, file_search, git_blame, kube};
use std::sync::atomic::Ordering;
use tauri::Manager;

/// Closes every connection and terminal and saves the session logs, before the app quits or an
/// update replaces it. The caller sets `AppState::closing` first, so this runs once.
pub(crate) async fn finish_sessions(app: tauri::AppHandle) {
    crate::agent_channel::finish(&app).await;
    let state = app.state::<AppState>();
    state.api_runtime.shutdown();
    state.kube_terminals.shutdown();
    app.state::<file_search::Searches>().cancel_all();
    app.state::<git_blame::Blames>().cancel_all();
    state.locals.shutdown();
    state.connections.shutdown();
    let forwards = app.state::<kube::PortForwards>().inner().clone();
    forwards.shutdown();
    let connections = state.connections.clone();
    let kube_terminals = state.kube_terminals.clone();
    let _ = tokio::time::timeout(std::time::Duration::from_secs(3), async {
        while !connections.entries.lock().unwrap().is_empty()
            || !kube_terminals.is_empty()
            || !forwards.is_empty()
        {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    })
    .await;
    let logs = connections.logs.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        if !logs.shutdown() {
            rfd::MessageDialog::new()
                .set_title(Msg::NATIVE_LIB_SESSION_LOG_STORAGE_TIMEOUT.text())
                .set_description(Msg::NATIVE_LIB_LOG_STORAGE_DID_NOT_COMPLETE.text())
                .set_level(rfd::MessageLevel::Warning)
                .show();
        }
    })
    .await;
}

pub(crate) fn on_run_event(app: &tauri::AppHandle, event: tauri::RunEvent) {
    if let tauri::RunEvent::WindowEvent {
        label,
        event: tauri::WindowEvent::CloseRequested { .. },
        ..
    } = &event
        && label == "main"
        && let Some(window) = app.get_webview_window(label)
        && let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor())
    {
        let logical = size.to_logical::<f64>(scale);
        if let Ok(value) = serde_json::to_string(&(logical.width, logical.height)) {
            let _ = app.state::<AppState>().store.set_setting("window", &value);
        }
    }

    if let tauri::RunEvent::WindowEvent {
        label,
        event: tauri::WindowEvent::Destroyed,
        ..
    } = &event
        && let Some(id) = label.strip_prefix("terminal-")
    {
        let state = app.state::<AppState>();
        if let Ok(c) = state.connections.control(id) {
            let _ = c.stop.send(true);
        }
        state.detached.lock().unwrap().remove(id);
    }
    if let tauri::RunEvent::WindowEvent {
        label,
        event: tauri::WindowEvent::Destroyed,
        ..
    } = &event
        && let Some(id) = chat::window::of_window(label)
    {
        chat::window::closed(app, id.to_string());
    }

    if let tauri::RunEvent::ExitRequested { api, .. } = event {
        let state = app.state::<AppState>();
        if !state.closing.swap(true, Ordering::SeqCst) {
            api.prevent_exit();
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                finish_sessions(app.clone()).await;
                app.exit(0);
            });
        }
    } else if let tauri::RunEvent::Exit = event {
        app.state::<AppState>().locals.shutdown();
        app.state::<AppState>().chats.shutdown();
        app.state::<AppState>().connections.shutdown();
        desktop_files::clear_fetched(&app.state::<AppState>().directory);
    }
}

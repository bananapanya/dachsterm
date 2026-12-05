//! A chat tab in a window of its own (AC.4). The agent stays where it is, in the backend; only the
//! channel its events go to moves. The main window hands the new one what the chat shows so far,
//! and events written in between are held for it (`outlet`).
use super::{Agent, end, outlet::Outlet};
use crate::ui_text::MessageKey as Msg;
use crate::{AppState, storage::Result};
use tauri::{Manager, State};

/// A conversation larger than this does not move; the tab stays where it is.
const MAX_HANDOVER: usize = 64 * 1024 * 1024;

fn label(id: &str) -> String {
    format!("chat-{id}")
}

/// The chat whose window this is, from its label.
pub fn of_window(label: &str) -> Option<&str> {
    label.strip_prefix("chat-")
}

/// Opens chat `id` in a window of its own. `handover` is what the tab shows, for the new window;
/// the main window gives up the tab once this succeeds.
#[tauri::command]
pub async fn chat_detach(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
    title: String,
    handover: serde_json::Value,
) -> Result<()> {
    if window.label() != "main" || uuid::Uuid::parse_str(&id).is_err() {
        return Err(Msg::NATIVE_WINDOWS_INVALID_WINDOW.into());
    }
    let chat = state.chats.get(&id)?;
    let label = label(&id);
    if app.get_webview_window(&label).is_some() {
        return Err(Msg::NATIVE_WINDOWS_WINDOW_IS_ALREADY_DETACHED.into());
    }
    if handover.to_string().len() > MAX_HANDOVER {
        return Err(Msg::NATIVE_CHAT_CONVERSATION_IS_TOO_LARGE_TO.into());
    }
    let title: String = title
        .chars()
        .filter(|c| !c.is_control())
        .take(200)
        .collect();
    state
        .chats
        .moving
        .lock()
        .unwrap()
        .insert(id.clone(), handover);
    // Held from here, so what the agent writes while the window opens reaches the new one.
    let before = std::mem::replace(
        &mut *chat.events.lock().unwrap(),
        Outlet::Moving(Vec::new()),
    );
    let url = format!("index.html?chat={id}");
    if let Err(error) = crate::windows::open_window(&app, &label, url, &title, None) {
        state.chats.moving.lock().unwrap().remove(&id);
        if let Outlet::Tab(channel) = before {
            chat.show_in(channel);
        }
        return Err(error);
    }
    // A server's output is read again from the same byte once the new window attaches.
    if let Agent::Remote(_) = &chat.agent
        && let Some(reading) = chat.reading.lock().unwrap().take()
    {
        reading.abort();
    }
    Ok(())
}

/// What the main window handed over, once, to the window chat `id` moved to.
#[tauri::command]
pub fn chat_detached_info(
    window: tauri::WebviewWindow,
    state: State<AppState>,
    id: String,
) -> Result<serde_json::Value> {
    if window.label() != label(&id) {
        return Err(Msg::NATIVE_WINDOWS_INVALID_WINDOW.into());
    }
    state
        .chats
        .moving
        .lock()
        .unwrap()
        .remove(&id)
        .ok_or(Msg::NATIVE_WINDOWS_NO_WINDOW_TRANSFER_INFORMATION.into())
}

/// The chat's window is gone: its agent ends as a closed tab's does, and a login of the chat's
/// own closes with it. A terminal's connection the chat shared is left alone.
pub fn closed(app: &tauri::AppHandle, id: String) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        state.chats.moving.lock().unwrap().remove(&id);
        let Some(connection) = end(&state, id).await else {
            return;
        };
        if state.chats.links.lock().unwrap().contains(&connection)
            && let Ok(control) = state.connections.control(&connection)
        {
            let _ = control.stop.send(true);
        }
    });
}

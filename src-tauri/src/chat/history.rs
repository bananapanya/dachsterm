//! Chats after the app restarts (AC.9): the list of past chats, reading a server's chat again from
//! the start of its log, and stopping runners whose chat closed while their server was out of
//! reach. Only where a chat ran is stored, never what was said (`storage::chats`).
use super::{Agent, Chat, Remote, program::Program, runner};
use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState,
    ssh::Host,
    storage::{ChatRecord, Result, Store},
};
use russh::client;
use std::sync::{Arc, Mutex, atomic::AtomicU64};
use tauri::{State, ipc::Channel};

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| Msg::NATIVE_CHAT_UNABLE_TO_START_AGENT.to_string())?
}

/// The chats the app can show again or continue, last used first.
#[tauri::command]
pub async fn chat_history(state: State<'_, AppState>) -> Result<Vec<ChatRecord>> {
    let store = state.store.clone();
    let rows = blocking(move || store.chat_history()).await?;
    // A chat open now, in a tab or a window of its own, is not one to open again: a second
    // start under its ID fails, and closing that tab would end the first one's agent.
    let open = state.chats.open_ids();
    Ok(rows.into_iter().filter(|r| !open.contains(&r.id)).collect())
}

/// Takes a chat off the list. A runner still on its server is stopped with the next chat there.
#[tauri::command]
pub async fn chat_forget(state: State<'_, AppState>, id: String) -> Result<()> {
    let store = state.store.clone();
    blocking(move || store.chat_forget(&id)).await
}

/// Reads a server chat again from the start of its log, after the app restarted, and goes on
/// where it is: a turn still running, or an approval still waiting, comes back as it was.
#[tauri::command]
pub async fn chat_reopen(
    state: State<'_, AppState>,
    id: String,
    connection: String,
    on_event: Channel<super::ChatEvent>,
) -> Result<()> {
    if uuid::Uuid::parse_str(&id).is_err() {
        return Err(Msg::NATIVE_CHAT_INVALID_CHAT_ID.into());
    }
    let store = state.store.clone();
    let record = {
        let id = id.clone();
        blocking(move || store.chat(&id)).await?
    }
    .ok_or(Msg::NATIVE_CHAT_CHAT_IS_NOT_IN_THE_HISTORY.text())?;
    // A runner name the app did not make never reaches a script.
    let runner = record
        .runner
        .filter(|r| runner::valid_id(r))
        .ok_or(Msg::NATIVE_CHAT_NO_RUNNER_IS_LEFT_ON.text())?;
    let program = Program::of(&record.program)?;
    let handle = state.connections.handle(&connection)?;
    if let Some(profile) = &record.profile_id {
        stop_waiting(state.store.clone(), handle.clone(), profile.clone());
    }
    let remote = Remote {
        runner,
        connection: Mutex::new(connection),
        offset: AtomicU64::new(0),
    };
    let store = state.store.clone();
    let Some(chat) = state.chats.insert(
        &id,
        Agent::Remote(remote),
        program.server_reader(),
        store.clone(),
    ) else {
        return Err(Msg::NATIVE_CHAT_CHAT_IS_ALREADY_RUNNING.into());
    };
    let connections = state.connections.clone();
    state.chats.attach(&chat, handle, connections, on_event);
    // The list's order only; the chat runs whether or not this is written.
    let _ = blocking(move || store.chat_used(&id)).await;
    Ok(())
}

/// Records a chat that started, so the list offers it after a restart. A chat that cannot be
/// recorded still runs; it is only missing from the list.
pub(super) async fn started(store: Arc<Store>, chat: ChatRecord) {
    let _ = blocking(move || store.chat_started(&chat)).await;
}

/// Remembers the session the agent named, which continuing the chat later needs. Only a UUID, as
/// both agents name theirs, is kept.
pub(super) fn named(chat: &Chat, session: &str) {
    if uuid::Uuid::parse_str(session).is_err() {
        return;
    }
    let (store, id, session) = (chat.store.clone(), chat.id.clone(), session.to_string());
    tauri::async_runtime::spawn_blocking(move || {
        let _ = store.chat_named(&id, &session);
    });
}

/// The chat's runner is gone from the server, or will be stopped with the next chat there.
pub(super) async fn closed(store: Arc<Store>, id: String, runner: String, stopped: bool) {
    let _ = blocking(move || {
        if stopped {
            store.chat_runner_gone(&id, &runner)
        } else {
            store.chat_stop_later(&id)
        }
    })
    .await;
}

/// Stops, in the background, the runners on `profile`'s server whose chats closed while it was
/// out of reach. Each is stopped once; the task ends when the list is done.
pub(super) fn stop_waiting(store: Arc<Store>, handle: Arc<client::Handle<Host>>, profile: String) {
    tauri::async_runtime::spawn(async move {
        let waiting = {
            let store = store.clone();
            blocking(move || store.chats_to_stop(&profile)).await
        };
        for (id, name) in waiting.unwrap_or_default() {
            if !runner::valid_id(&name) || runner::stop(&handle, &name).await.is_err() {
                continue;
            }
            closed(store.clone(), id, name, true).await;
        }
    });
}

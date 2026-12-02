//! Agent chat (AC, docs/design/agent-chat.md): a conversation with an agent CLI in a chat tab
//! instead of a terminal. Over SSH the connection stops after login (`login_only`) and the agent
//! runs detached on the server (`runner`); on this PC it is a child process (`local`). Either way
//! its output reaches the tab as `ChatEvent`s. The agent is `claude` or `codex` (`program`).
use crate::ui_text::MessageKey as Msg;
mod approval;
pub mod attach;
mod claude;
mod codex;
mod event;
mod graph;
pub mod history;
mod local;
mod outlet;
mod program;
mod runner;
mod sockets;
pub mod window;

use crate::{
    AppState, login_only,
    ssh::{Connections, Event, Host, Sink},
    storage::{ChatRecord, Result, Store},
};
pub use event::{ChatEvent, EndReason};
use program::{Change, Program, StartSettings};
use russh::client;
use std::{
    collections::{HashMap, HashSet},
    ops::ControlFlow,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
use tauri::{Manager, State, async_runtime::JoinHandle, ipc::Channel};
use uuid::Uuid;

/// Open chats by their own ID. A chat over SSH outlives the connection it talks through: the agent
/// keeps working on the server and a later connection attaches where the last one stopped (AC.9).
#[derive(Default)]
pub struct Chats {
    entries: Mutex<HashMap<String, Arc<Chat>>>,
    /// Login-only connections opened for chats, the only ones `chat_disconnect` closes.
    links: Arc<Mutex<HashSet<String>>>,
    /// What a tab moving to a window of its own hands to that window, by chat (AC.4).
    moving: Mutex<HashMap<String, serde_json::Value>>,
}

/// Where the agent runs.
enum Agent {
    Remote(Remote),
    Local(Box<local::LocalAgent>),
}

/// An agent on a server, in the runner folder `runner`.
struct Remote {
    runner: String,
    /// The SSH connection it is reached through: the chat's own, or a terminal's it shares.
    connection: Mutex<String>,
    /// Output bytes already handed on. Moves line by line, so an attach can stop at any time.
    offset: AtomicU64,
}

struct Chat {
    /// Its own ID, under which the chat history also keeps it (AC.9).
    id: String,
    store: Arc<Store>,
    agent: Agent,
    /// One message at a time, so the agent reads them in the order they were sent.
    sending: tokio::sync::Mutex<()>,
    reading: Mutex<Option<JoinHandle<()>>>,
    /// Kept across attaches, since a reply being streamed can be cut between two of its lines.
    reader: Mutex<program::Reader>,
    /// Where the chat's events go: the tab's channel, or held while the tab moves (AC.4).
    events: Mutex<outlet::Outlet>,
    /// Approvals the agent is waiting for, with the input each answer must carry back. They stay
    /// while the chat is disconnected, so an answer after reconnecting still finds its input.
    asking: Mutex<HashMap<String, serde_json::Value>>,
}

impl Chats {
    fn get(&self, id: &str) -> Result<Arc<Chat>> {
        self.entries
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| Msg::NATIVE_CHAT_CHAT_SESSION_NOT_STARTED.into())
    }
    /// Records a started chat, or gives back `None` if another start for this ID won the race.
    fn insert(
        &self,
        id: &str,
        agent: Agent,
        reader: program::Reader,
        store: Arc<Store>,
    ) -> Option<Arc<Chat>> {
        let mut entries = self.entries.lock().unwrap();
        if entries.contains_key(id) {
            return None;
        }
        let chat = Arc::new(Chat {
            id: id.to_string(),
            store,
            agent,
            sending: Default::default(),
            reading: Mutex::new(None),
            reader: Mutex::new(reader),
            events: Mutex::default(),
            asking: Mutex::default(),
        });
        entries.insert(id.to_string(), chat.clone());
        Some(chat)
    }
    /// Forgets a chat and stops reading its output. The agent itself is left as it is.
    fn take(&self, id: &str) -> Option<Arc<Chat>> {
        let chat = self.entries.lock().unwrap().remove(id)?;
        if let Some(reading) = chat.reading.lock().unwrap().take() {
            reading.abort();
        }
        Some(chat)
    }
    /// Reads the agent's output through `handle` from where the last reading stopped.
    fn attach(
        &self,
        chat: &Arc<Chat>,
        handle: Arc<client::Handle<Host>>,
        connections: Arc<Connections>,
        events: Channel<ChatEvent>,
    ) {
        let mut reading = chat.reading.lock().unwrap();
        // A reader on a connection that has not noticed it is gone yet would read on in parallel.
        if let Some(old) = reading.take() {
            old.abort();
        }
        chat.show_in(events);
        let read = read(handle, connections, chat.clone());
        *reading = Some(tauri::async_runtime::spawn(read));
    }
}

impl Chat {
    /// Hands an event to the tab. False once the tab has gone.
    fn emit(&self, event: ChatEvent) -> bool {
        let routed = self.events.lock().unwrap().route(event);
        match routed {
            Some((channel, event)) => channel.send(event).is_ok(),
            None => true,
        }
    }

    /// Makes `channel` the tab's, after sending it what was held while the tab moved.
    fn show_in(&self, channel: Channel<ChatEvent>) {
        loop {
            let held = self.events.lock().unwrap().drain_into(&channel);
            if held.is_empty() {
                return;
            }
            for event in held {
                let _ = channel.send(event);
            }
        }
    }
}

/// Logs in to the session for a chat tab. State, login questions and host keys come as the same
/// events a terminal gets, and are answered with `auth_reply` and `trust_host`.
#[tauri::command]
pub async fn chat_open(
    app: tauri::AppHandle,
    id: String,
    profile_id: String,
    on_event: Channel<Event>,
) -> Result<()> {
    if Uuid::parse_str(&id).is_err() {
        return Err(Msg::NATIVE_CHAT_INVALID_CONNECTION_ID.into());
    }
    let state = app.state::<AppState>();
    if state.closing.load(Ordering::SeqCst) {
        return Err(Msg::NATIVE_CHAT_APPLICATION_IS_CLOSING.into());
    }
    let profile = login_only::saved_profile(&app, profile_id).await?;
    if profile.protocol != "ssh" {
        return Err(Msg::NATIVE_CHAT_CHAT_SESSIONS_CAN_ONLY_BE.into());
    }
    let sink: Sink = Arc::new(move |event| {
        on_event
            .send(event)
            .map_err(|_| Msg::NATIVE_CHAT_CHAT_SUBSCRIPTION_HAS_ENDED.into())
    });
    let mut request = login_only::request(&app, id.clone(), profile, sink).await?;
    // The agent signs and pushes through it as the session allows (AC.11).
    request.forward = true;
    let links = state.chats.links.clone();
    let registered = {
        let (links, id) = (links.clone(), id.clone());
        move || {
            links.lock().unwrap().insert(id);
        }
    };
    login_only::start(request, None, registered, move || {
        links.lock().unwrap().remove(&id);
    })
}

/// Closes a connection `chat_open` made. The chats on it stay, to be attached again.
#[tauri::command]
pub async fn chat_disconnect(state: State<'_, AppState>, id: String) -> Result<()> {
    if !state.chats.links.lock().unwrap().contains(&id) {
        return Ok(());
    }
    if let Ok(control) = state.connections.control(&id) {
        let _ = control.stop.send(true);
    }
    Ok(())
}

/// The agent's reader and its first lines, or why the start settings cannot be used.
fn prepare(program: Program, start: &StartSettings) -> Result<(program::Reader, Vec<String>)> {
    let mut reader = program.reader();
    let opening = reader.opening(start)?;
    Ok((reader, opening))
}

/// What the chat history keeps of a chat that started.
fn record(id: &str, profile: Option<String>, program: Program, folder: &str) -> ChatRecord {
    ChatRecord {
        id: id.to_string(),
        profile_id: profile,
        program: program.name().to_string(),
        folder: folder.to_string(),
        session: None,
        runner: None,
        used_at: 0,
    }
}

/// Starts `program` in `folder` (empty: the login folder) through SSH connection `connection`,
/// the chat's own or a terminal's, with the permission mode, model and effort of `start`, and
/// the session it continues, if any (AC.9).
#[tauri::command]
pub async fn chat_start(
    state: State<'_, AppState>,
    id: String,
    connection: String,
    folder: String,
    program: String,
    start: Option<StartSettings>,
    on_event: Channel<ChatEvent>,
) -> Result<()> {
    if Uuid::parse_str(&id).is_err() {
        return Err(Msg::NATIVE_CHAT_INVALID_CHAT_ID.into());
    }
    let program = Program::of(&program)?;
    let start = start.unwrap_or_default();
    let (reader, opening) = prepare(program, &start)?;
    if let Some(problem) = runner::folder_problem(&folder) {
        return Err(problem.into());
    }
    let handle = state.connections.handle(&connection)?;
    if state.chats.entries.lock().unwrap().contains_key(&id) {
        return Err(Msg::NATIVE_CHAT_CHAT_IS_ALREADY_RUNNING.into());
    }
    let profile = state.connections.control(&connection).ok();
    let profile = profile.map(|control| control.profile.id.clone());
    if let Some(profile) = &profile {
        history::stop_waiting(state.store.clone(), handle.clone(), profile.clone());
    }
    let path = runner::locate(&handle, program.name()).await?;
    let name = Uuid::new_v4().simple().to_string();
    let argv: Vec<String> = std::iter::once(path)
        .chain(program.arguments(&start))
        .collect();
    let forwarding = sockets::forwarding(&state.connections, &connection, &handle, &name).await;
    runner::start(&handle, &name, &folder, &argv, &forwarding).await?;
    let remote = Remote {
        runner: name.clone(),
        connection: Mutex::new(connection),
        offset: AtomicU64::new(0),
    };
    let store = state.store.clone();
    let agent = Agent::Remote(remote);
    let Some(chat) = state.chats.insert(&id, agent, reader, store.clone()) else {
        let _ = runner::stop(&handle, &name).await;
        return Err(Msg::NATIVE_CHAT_CHAT_IS_ALREADY_RUNNING.into());
    };
    state
        .chats
        .attach(&chat, handle, state.connections.clone(), on_event);
    // Without its saved session the list could not offer it again.
    if profile.is_some() {
        let mut started = record(&id, profile, program, &folder);
        started.runner = Some(name);
        started.session = start.resumed().map(String::from);
        history::started(store, started).await;
    }
    open_conversation(&state, &id, opening).await
}

/// Reads on through `connection` after the chat's connection was lost. Output the agent wrote in
/// the meantime, approvals it asked for among it, comes first.
#[tauri::command]
pub async fn chat_attach(
    state: State<'_, AppState>,
    id: String,
    connection: String,
    on_event: Channel<ChatEvent>,
) -> Result<()> {
    let chat = state.chats.get(&id)?;
    let Agent::Remote(remote) = &chat.agent else {
        // An agent on this PC is read all along; a window it moved to takes its events (AC.4).
        chat.show_in(on_event);
        return Ok(());
    };
    let handle = state.connections.handle(&connection)?;
    *remote.connection.lock().unwrap() = connection;
    state
        .chats
        .attach(&chat, handle, state.connections.clone(), on_event);
    Ok(())
}

/// Starts `program` on this PC in `folder` (empty: the home folder).
#[tauri::command]
pub async fn chat_start_local(
    state: State<'_, AppState>,
    id: String,
    folder: String,
    program: String,
    start: Option<StartSettings>,
    on_event: Channel<ChatEvent>,
) -> Result<()> {
    if Uuid::parse_str(&id).is_err() {
        return Err(Msg::NATIVE_CHAT_INVALID_CHAT_ID.into());
    }
    let program = Program::of(&program)?;
    let start = start.unwrap_or_default();
    let (reader, opening) = prepare(program, &start)?;
    if state.chats.entries.lock().unwrap().contains_key(&id) {
        return Err(Msg::NATIVE_CHAT_CHAT_IS_ALREADY_RUNNING.into());
    }
    let mut started = record(&id, None, program, &folder);
    started.session = start.resumed().map(String::from);
    let arguments = program.arguments(&start);
    let (agent, stdout, stderr) = tauri::async_runtime::spawn_blocking(move || {
        let folder = local::folder(&folder)?;
        let path = local::locate(program.name())?;
        local::start(&path, &arguments, &folder)
    })
    .await
    .map_err(|_| Msg::NATIVE_CHAT_UNABLE_TO_START_AGENT.to_string())??;
    let store = state.store.clone();
    let agent = Agent::Local(Box::new(agent));
    let Some(chat) = state.chats.insert(&id, agent, reader, store.clone()) else {
        return Err(Msg::NATIVE_CHAT_CHAT_IS_ALREADY_RUNNING.into());
    };
    chat.show_in(on_event);
    let task = tauri::async_runtime::spawn(read_local(stdout, stderr, chat.clone()));
    *chat.reading.lock().unwrap() = Some(task);
    history::started(store, started).await;
    open_conversation(&state, &id, opening).await
}

/// What the agent is told first: what it offers, and for Codex the conversation itself.
async fn open_conversation(state: &AppState, id: &str, opening: Vec<String>) -> Result<()> {
    for line in opening {
        deliver(state, id, &line).await?;
    }
    Ok(())
}

/// Hands the agent one user message. Messages queue on the server while a turn is running.
#[tauri::command]
pub async fn chat_send(state: State<'_, AppState>, id: String, text: String) -> Result<()> {
    if text.trim().is_empty() {
        return Err(Msg::NATIVE_CHAT_PLEASE_ENTER_THE_MESSAGE_CONTENT.into());
    }
    change(&state, &id, |agent| {
        let line = agent.user_message(&text)?;
        if line.len() > runner::MAX_MESSAGE {
            return Err(Msg::NATIVE_CHAT_MESSAGE_IS_TOO_LARGE.into());
        }
        Ok(Change::Line(line))
    })
    .await
}

/// Stops the turn that is running. The agent stays and takes the next message.
#[tauri::command]
pub async fn chat_interrupt(state: State<'_, AppState>, id: String) -> Result<()> {
    change(&state, &id, |agent| Ok(agent.interrupt())).await
}

/// Asks how full the context window is. The answer comes as a `Context` event.
#[tauri::command]
pub async fn chat_context(state: State<'_, AppState>, id: String) -> Result<()> {
    change(&state, &id, |agent| Ok(agent.context())).await
}

/// Switches the model for the next turns. A refusal comes as a `Problem` event.
#[tauri::command]
pub async fn chat_set_model(state: State<'_, AppState>, id: String, model: String) -> Result<()> {
    change(&state, &id, |agent| agent.model(&model)).await
}

/// Changes the effort level for the next turns.
#[tauri::command]
pub async fn chat_set_effort(state: State<'_, AppState>, id: String, level: String) -> Result<()> {
    change(&state, &id, |agent| agent.effort(&level)).await
}

/// Changes the permission mode. The new mode comes back as a `Mode` event.
#[tauri::command]
pub async fn chat_set_mode(state: State<'_, AppState>, id: String, mode: String) -> Result<()> {
    change(&state, &id, |agent| agent.mode(&mode)).await
}

/// Turns Ultracode on or off for this session. It runs as a short turn of its own.
#[tauri::command]
pub async fn chat_set_ultracode(state: State<'_, AppState>, id: String, on: bool) -> Result<()> {
    change(&state, &id, |agent| agent.ultracode(on)).await
}

/// Asks for the session's cost and the account's usage limits; they come as a `Usage` event.
#[tauri::command]
pub async fn chat_usage(state: State<'_, AppState>, id: String) -> Result<()> {
    change(&state, &id, |agent| Ok(agent.usage())).await
}

/// Answers an approval the agent is waiting for. `answers` answers the question tool, by question.
#[tauri::command]
pub async fn chat_answer(
    state: State<'_, AppState>,
    id: String,
    request: String,
    allow: bool,
    answers: Option<HashMap<String, String>>,
) -> Result<()> {
    let chat = state.chats.get(&id)?;
    let input = chat
        .asking
        .lock()
        .unwrap()
        .remove(&request)
        .ok_or(Msg::NATIVE_CHAT_THIS_REQUEST_HAS_ALREADY_BEEN.text())?;
    let decision = match (allow, answers) {
        (false, _) => approval::Decision::Deny,
        (true, Some(answers)) => approval::Decision::Answer(answers),
        (true, None) => approval::Decision::Allow,
    };
    let line = chat
        .reader
        .lock()
        .unwrap()
        .answer(&request, &input, decision);
    deliver(&state, &id, &line).await
}

/// One line to the agent's input, in the order lines were given.
async fn deliver(state: &AppState, id: &str, line: &str) -> Result<()> {
    let chat = state.chats.get(id)?;
    let _order = chat.sending.lock().await;
    write(state, &chat, line).await
}

/// Builds what a request comes to from the agent's state and carries it out. Building waits for
/// the lines before it, so a Codex request ID follows the order the agent reads them in.
async fn change(
    state: &AppState,
    id: &str,
    build: impl FnOnce(&mut program::Reader) -> Result<Change>,
) -> Result<()> {
    let chat = state.chats.get(id)?;
    let _order = chat.sending.lock().await;
    let built = build(&mut chat.reader.lock().unwrap())?;
    match built {
        Change::Line(line) => write(state, &chat, &line).await,
        Change::Event(event) => {
            // A tab that is gone sees nothing; the agent still takes the change.
            chat.emit(event);
            Ok(())
        }
        Change::Nothing => Ok(()),
    }
}

async fn write(state: &AppState, chat: &Chat, line: &str) -> Result<()> {
    match &chat.agent {
        Agent::Remote(remote) => {
            let connection = remote.connection.lock().unwrap().clone();
            let handle = state
                .connections
                .handle(&connection)
                .map_err(|_| Msg::NATIVE_CHAT_CONNECTION_TO_THE_SERVER_WAS.to_string())?;
            runner::send(&handle, &remote.runner, line).await
        }
        Agent::Local(agent) => agent.send(line).await,
    }
}

/// Ends the agent and, over SSH, removes its folder on the server. The connection is the caller's
/// to close (`chat_disconnect`), since it may be a terminal's.
#[tauri::command]
pub async fn chat_close(state: State<'_, AppState>, id: String) -> Result<()> {
    end(&state, id).await;
    Ok(())
}

/// Ends the agent of chat `id` and gives back the connection it was reached through, if any.
async fn end(state: &AppState, id: String) -> Option<String> {
    match state.chats.take(&id).as_deref().map(|chat| &chat.agent) {
        Some(Agent::Local(agent)) => {
            agent.stop();
            None
        }
        Some(Agent::Remote(remote)) => {
            let connection = remote.connection.lock().unwrap().clone();
            // A runner that cannot be stopped now, because the chat is disconnected, is stopped
            // with the next chat on that server (AC.9).
            let stopped = match state.connections.handle(&connection) {
                Ok(handle) => runner::stop(&handle, &remote.runner).await.is_ok(),
                Err(_) => false,
            };
            history::closed(state.store.clone(), id, remote.runner.clone(), stopped).await;
            Some(connection)
        }
        None => None,
    }
}

/// Hands each output line's events to the tab, and stops once the tab has gone. A server's log
/// past its limit stops at the end of a turn, for the tab to go on in a new runner (AC.9).
fn forward(chat: &Chat) -> impl FnMut(&str) -> ControlFlow<()> + Send + '_ {
    move |line| {
        let events_of_line = chat.reader.lock().unwrap().read(line);
        let mut turn_over = false;
        for event in events_of_line {
            match &event {
                ChatEvent::ApprovalAsked { request, input, .. } => {
                    chat.asking
                        .lock()
                        .unwrap()
                        .insert(request.clone(), input.clone());
                }
                ChatEvent::Started { session, .. } => history::named(chat, session),
                ChatEvent::TurnFinished { .. } => turn_over = true,
                _ => {}
            }
            if !chat.emit(event) {
                return ControlFlow::Break(());
            }
        }
        match &chat.agent {
            Agent::Remote(remote)
                if turn_over && remote.offset.load(Ordering::SeqCst) > runner::LOG_CAP =>
            {
                chat.emit(ChatEvent::LogFull);
                ControlFlow::Break(())
            }
            _ => ControlFlow::Continue(()),
        }
    }
}

async fn read(handle: Arc<client::Handle<Host>>, connections: Arc<Connections>, chat: Arc<Chat>) {
    let Agent::Remote(remote) = &chat.agent else {
        return;
    };
    let runner = &remote.runner;
    let connection = remote.connection.lock().unwrap().clone();
    let links = sockets::links(&connections, &connection);
    let through = links.agent.then_some((&*connections, connection.as_str()));
    let lines = forward(&chat);
    let result = runner::attach(&handle, runner, &remote.offset, &links, through, lines).await;
    let (reason, detail) = match result {
        Ok(runner::Attached::Stopped) => return,
        Ok(runner::Attached::Exited) => {
            (EndReason::Exited, runner::last_error(&handle, runner).await)
        }
        Err(_) if handle.is_closed() => (EndReason::Disconnected, None),
        Err(message) => (EndReason::Unreadable, Some(message)),
    };
    chat.emit(ChatEvent::Ended { reason, detail });
}

async fn read_local(
    stdout: tokio::process::ChildStdout,
    stderr: tokio::process::ChildStderr,
    chat: Arc<Chat>,
) {
    let errors = tauri::async_runtime::spawn(local::error_tail(stderr));
    let (reason, detail) = match local::read_lines(stdout, forward(&chat)).await {
        Ok(false) => return,
        Ok(true) => (EndReason::Exited, errors.await.ok().flatten()),
        Err(message) => (EndReason::Unreadable, Some(message)),
    };
    chat.emit(ChatEvent::Ended { reason, detail });
}

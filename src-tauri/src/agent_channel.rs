//! The agent channel (AW.10): agent sessions the app started, with the user's choice, leave short
//! messages for each other through an MCP server of three tools (`peers`, `send`, `inbox`). It
//! joins what the agents' own messaging cannot reach: Claude Code and Codex, this PC and a server,
//! two servers. It is not a way into the app: no tool touches files, logs, terminals, tunnels or
//! secrets, and a message reaches its reader only when that agent asks for its inbox.
//!
//! The server listens on this PC's 127.0.0.1 only while a session is in the channel. Each session
//! has its own random token, which is its identity: the sender of a message is whoever holds the
//! token, never what the request says. A server's session reaches the channel through its SSH
//! connection's remote forward, and a WSL session through the app's own executable as a relay.
pub(crate) mod app_env;
pub(crate) mod commands;
pub(crate) mod http;
pub(crate) mod hub;
mod mcp;
pub mod relay;
pub(crate) mod remote;
mod server;
#[cfg(test)]
mod tests;

use hub::{Hub, LinkKey, Member, Party, Program, Seen, Spec};
use serde::Serialize;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard},
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use zeroize::Zeroizing;

/// The variable that carries a session's token to its agent.
pub const TOKEN_VARIABLE: &str = "DACHSTERM_MCP_TOKEN";

/// What the channel needs from the app, so the channel itself runs in tests without one.
pub(crate) trait Environment: Send + Sync {
    /// Whether the tab or connection that keeps a member is still there.
    fn alive(&self, link: &LinkKey) -> bool;
    fn notify(&self, notice: Notice);
    /// The sessions the agent monitor last saw on a machine.
    fn seen(&self, machine: &str) -> Vec<Seen>;
    /// A member left: what was made for it on this PC or its server goes too.
    fn gone(&self, member: Member);
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Notice {
    /// A message waits for `to`. Only who, never what.
    Message { from: NoticeParty, to: NoticeParty },
    /// Two sessions exchanged too many messages without the user; the channel stopped.
    Paused { between: [String; 2] },
    /// Someone joined or left, or the channel was resumed.
    Changed,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NoticeParty {
    member: String,
    tab: String,
    name: String,
}
impl From<&Party> for NoticeParty {
    fn from(p: &Party) -> Self {
        Self {
            member: p.member.clone(),
            tab: p.tab.clone(),
            name: p.name.clone(),
        }
    }
}

pub(crate) struct Core {
    hub: Mutex<Hub>,
    server: Mutex<Option<server::Server>>,
    starting: tokio::sync::Mutex<()>,
    env: Box<dyn Environment>,
}

pub(crate) fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

impl Core {
    pub fn new(env: Box<dyn Environment>) -> Arc<Self> {
        Arc::new(Self {
            hub: Mutex::default(),
            server: Mutex::default(),
            starting: tokio::sync::Mutex::default(),
            env,
        })
    }
    pub fn lock(&self) -> MutexGuard<'_, Hub> {
        self.hub.lock().unwrap()
    }
    pub fn notify(&self, notice: Notice) {
        self.env.notify(notice);
    }
    pub fn port(&self) -> Option<u16> {
        self.server.lock().unwrap().as_ref().map(|s| s.port)
    }

    /// The listening port, opened now when the channel had no one.
    pub async fn ensure_server(self: &Arc<Self>) -> std::io::Result<u16> {
        let _one = self.starting.lock().await;
        if let Some(port) = self.port() {
            return Ok(port);
        }
        let server = server::start(self.clone()).await?;
        let port = server.port;
        *self.server.lock().unwrap() = Some(server);
        Ok(port)
    }

    /// A new member and its token, or None when the channel is full.
    pub fn join(&self, spec: Spec) -> Option<(String, Zeroizing<String>)> {
        let joined = self.lock().join(spec, Instant::now(), now_ms());
        if joined.is_some() {
            self.notify(Notice::Changed);
        }
        joined
    }

    /// Takes members out; `gone` is the caller's, so a disconnect can wait for the cleanup.
    pub fn remove_where(&self, pick: impl Fn(&Member) -> bool) -> Vec<Member> {
        let gone = {
            let mut hub = self.lock();
            let ids: Vec<String> = hub
                .members()
                .filter(|m| pick(m))
                .map(|m| m.id.clone())
                .collect();
            ids.iter()
                .filter_map(|id| hub.leave(id))
                .collect::<Vec<_>>()
        };
        if !gone.is_empty() {
            self.notify(Notice::Changed);
            self.stop_if_empty();
        }
        gone
    }

    pub fn leave(&self, member: &str) -> bool {
        let gone = self.remove_where(|m| m.id == member);
        let left = !gone.is_empty();
        gone.into_iter().for_each(|m| self.env.gone(m));
        left
    }

    /// Members whose tab or connection is gone, or that waited too long for their tab, leave.
    pub fn prune(&self) {
        let links = self.lock().links(Instant::now());
        let dead: Vec<String> = links
            .into_iter()
            .filter(|(_, link, expired)| *expired || !self.env.alive(link))
            .map(|(id, ..)| id)
            .collect();
        if !dead.is_empty() {
            let gone = self.remove_where(|m| dead.contains(&m.id));
            gone.into_iter().for_each(|m| self.env.gone(m));
        }
        self.stop_if_empty();
    }

    fn stop_if_empty(&self) {
        let hub = self.lock();
        if hub.is_empty()
            && let Some(server) = self.server.lock().unwrap().take()
        {
            server.stop();
        }
    }

    /// The app is quitting: the server closes and every member leaves.
    pub fn shutdown(&self) -> Vec<Member> {
        let gone = self.remove_where(|_| true);
        if let Some(server) = self.server.lock().unwrap().take() {
            server.stop();
        }
        gone
    }

    pub fn user_input(&self, member: &str) {
        self.lock().user_input(member);
    }

    pub fn resume(&self) {
        if self.lock().resume() {
            self.notify(Notice::Changed);
        }
    }

    /// What the agent monitor saw of each member's session, matching members to sessions first.
    /// The monitor is read outside the channel's lock.
    pub fn facts(&self) -> HashMap<String, Seen> {
        let mut machines: Vec<String> = self.lock().members().map(|m| m.machine.clone()).collect();
        machines.sort();
        machines.dedup();
        let seen: Vec<(String, Vec<Seen>)> = machines
            .into_iter()
            .map(|machine| {
                let list = self.env.seen(&machine);
                (machine, list)
            })
            .collect();
        let mut hub = self.lock();
        let mut facts = HashMap::new();
        for (machine, list) in seen {
            hub.link_sessions(&machine, &list);
            facts.extend(list.into_iter().map(|s| (s.key.clone(), s)));
        }
        facts
    }

    pub fn state(&self) -> ChannelState {
        self.facts();
        let port = self.port();
        let hub = self.lock();
        let session_of = |member: &str| hub.member(member).and_then(|m| m.session.clone());
        let party = |p: &Party| PartyState {
            session: session_of(&p.member),
            agent: None,
            name: p.name.clone(),
        };
        ChannelState {
            port,
            paused: hub.paused().cloned(),
            members: hub
                .members()
                .map(|m| MemberState {
                    member: m.id.clone(),
                    tab: m.tab.clone(),
                    name: m.name.clone(),
                    program: m.program,
                    machine: m.machine.clone(),
                    ready: !matches!(m.link, hub::Link::Waiting),
                    session: m.session.clone(),
                    methods: m.methods.iter().cloned().collect(),
                })
                .collect(),
            messages: hub
                .log()
                .map(|s| MessageState {
                    id: format!("channel-{}", s.id),
                    at: s.at_ms,
                    from: party(&s.from),
                    to: party(&s.to),
                    summary: s.text.clone(),
                })
                .collect(),
        }
    }
}

/// What the screens show of the channel. Message summaries only, as the agent monitor shows its
/// own: the first line, shortened.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelState {
    port: Option<u16>,
    paused: Option<[String; 2]>,
    members: Vec<MemberState>,
    messages: Vec<MessageState>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MemberState {
    member: String,
    tab: String,
    name: String,
    program: Program,
    machine: String,
    ready: bool,
    session: Option<String>,
    methods: Vec<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MessageState {
    id: String,
    at: i64,
    from: PartyState,
    to: PartyState,
    summary: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PartyState {
    session: Option<String>,
    agent: Option<String>,
    name: String,
}

/// The app's channel, managed by Tauri.
pub struct AgentChannel(pub(crate) Arc<Core>);
impl AgentChannel {
    pub fn new(app: tauri::AppHandle) -> Self {
        Self(Core::new(Box::new(app_env::AppEnv { app })))
    }
}

/// Before an SSH tab disconnects: its sessions leave, and their token files on the server are
/// removed while the connection still works. `stop` then ends the connection.
pub fn before_disconnect(
    app: &tauri::AppHandle,
    connection: &str,
    stop: impl FnOnce() + Send + 'static,
) {
    use tauri::Manager;
    let core = app.state::<AgentChannel>().0.clone();
    let gone = core.remove_where(|m| m.machine == format!("ssh:{connection}"));
    if gone.is_empty() {
        return stop();
    }
    let app = app.clone();
    // Owned by the disconnect: ends after the cleanup's own time limits.
    tauri::async_runtime::spawn(async move {
        for member in gone {
            app_env::cleanup(&app, member).await;
        }
        stop();
    });
}

/// The app is quitting: the server closes, and token files on servers go while they can.
pub async fn finish(app: &tauri::AppHandle) {
    use tauri::Manager;
    let gone = app.state::<AgentChannel>().0.shutdown();
    let cleanup = async {
        for member in gone {
            app_env::cleanup(app, member).await;
        }
    };
    let _ = tokio::time::timeout(std::time::Duration::from_secs(3), cleanup).await;
}

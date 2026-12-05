//! The channel's view of the running app: which tabs and connections are still there, what the
//! agent monitor saw, the screens to tell, and what to clean up when a member leaves.
use super::{
    Environment, Notice,
    hub::{Link, LinkKey, Member, Program, Seen},
};
use crate::{AppState, agent_monitor::AgentMonitors};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// The screens' event. It names who wrote to whom, never what.
pub const EVENT: &str = "agent-channel";
const CLEANUP_TIME: Duration = Duration::from_secs(5);
const RECENT_FILES: usize = 10;

pub(crate) struct AppEnv {
    pub app: AppHandle,
}

impl Environment for AppEnv {
    fn alive(&self, link: &LinkKey) -> bool {
        let state = self.app.state::<AppState>();
        match link {
            LinkKey::Waiting => true,
            LinkKey::Local(terminal) => state.locals.control(terminal).is_ok(),
            LinkKey::Ssh(connection) => state.connections.handle(connection).is_ok(),
        }
    }
    fn notify(&self, notice: Notice) {
        let _ = self.app.emit(EVENT, notice);
    }
    fn seen(&self, machine: &str) -> Vec<Seen> {
        let sessions = self.app.state::<AgentMonitors>().sessions(machine);
        sessions
            .into_iter()
            .map(|view| {
                let mut edited = view.edited.clone();
                edited.sort_by_key(|(_, at)| std::cmp::Reverse(*at));
                Seen {
                    key: view.key,
                    program: Some(match view.program {
                        agent_monitor::Program::Claude => Program::Claude,
                        agent_monitor::Program::Codex => Program::Codex,
                    }),
                    cwd: view.cwd,
                    started_ms: view.started_at,
                    state: match view.state {
                        agent_monitor::State::Working => "working",
                        agent_monitor::State::Waiting => "waiting",
                        agent_monitor::State::Idle => "idle",
                    }
                    .into(),
                    branch: view.git_branch,
                    files: edited
                        .into_iter()
                        .take(RECENT_FILES)
                        .map(|(path, _)| path)
                        .collect(),
                }
            })
            .collect()
    }
    fn gone(&self, member: Member) {
        let app = self.app.clone();
        // Owned by the leaving member: ends within the cleanup's time limits.
        tauri::async_runtime::spawn(async move { cleanup(&app, member).await });
    }
}

/// Removes what was made for a member: the Claude Code config file of this PC, or the server's
/// forward and token file. A server that cannot be reached keeps a file whose token is dead.
pub(crate) async fn cleanup(app: &AppHandle, member: Member) {
    if let Some(path) = &member.local_file {
        let _ = tokio::fs::remove_file(path).await;
    }
    if let Link::Ssh {
        connection,
        port,
        file,
        stop,
    } = member.link
    {
        stop.send_replace(true);
        let connections = app.state::<AppState>().connections.clone();
        let work = super::remote::undo(&connections, &connection, port, &file);
        let _ = tokio::time::timeout(CLEANUP_TIME, work).await;
    }
}

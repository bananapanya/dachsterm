//! What one agent session changed, for the review tab's session scope (AW.5): the files a Claude
//! Code session edited, or the commit a Codex session started at. Read when the review asks, from
//! the machine the monitor found the session on, the same way the monitor reads it. Only paths and
//! a commit hash come back; the conversation stays where it is.
use super::{
    AgentMonitors,
    statusline_setup::{Target, target},
};
use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
use agent_monitor::{
    Program,
    session_changes::{SessionChanges, changes_script, parse_changes},
};
use tauri::State;

/// The most bytes of edit records read from this PC's transcripts, newest first.
#[cfg(windows)]
const LOCAL_BUDGET: u64 = 128 << 20;
/// Through `sh`: what `grep` sends back. A server's link is slower than a pipe on this PC.
const NEARBY_BUDGET: u64 = 16 << 20;
const REMOTE_BUDGET: u64 = 4 << 20;

fn program_of(program: &str) -> Result<Program> {
    match program {
        "claude" => Ok(Program::Claude),
        "codex" => Ok(Program::Codex),
        _ => Err(Msg::NATIVE_AGENT_MONITOR_SESSION_NOT_FOUND.into()),
    }
}

/// `machine` is a monitor machine ID (`local`, `wsl:<name>`, `ssh:<connection id>`) and
/// `session_id` a session the monitor listed there.
#[tauri::command]
pub async fn agent_session_changes(
    state: State<'_, AppState>,
    monitors: State<'_, AgentMonitors>,
    machine: String,
    program: String,
    session_id: String,
) -> Result<SessionChanges> {
    let program = program_of(&program)?;
    let found = match target(&state, &monitors, &machine).await? {
        #[cfg(windows)]
        Target::Files(claude) => {
            let codex = super::codex_dir()?;
            tauri::async_runtime::spawn_blocking(move || {
                agent_monitor::session_changes::local_changes(
                    &claude,
                    &codex,
                    program,
                    &session_id,
                    LOCAL_BUDGET,
                )
            })
            .await
            .map_err(|_| Msg::NATIVE_AGENT_MONITOR_READ_FAILED.text())?
        }
        Target::Shell(source) => {
            let budget = match source {
                super::sources::Source::Ssh(_) => REMOTE_BUDGET,
                _ => NEARBY_BUDGET,
            };
            let nonce = uuid::Uuid::new_v4().simple().to_string();
            let script = changes_script(&nonce, program, &session_id, budget)
                .ok_or(Msg::NATIVE_AGENT_MONITOR_SESSION_NOT_FOUND.text())?;
            let output = source.run(script).await?;
            parse_changes(&output, &nonce, program)
                .map_err(|_| Msg::NATIVE_AGENT_MONITOR_READ_FAILED.text())?
        }
    };
    found.ok_or_else(|| Msg::NATIVE_AGENT_MONITOR_SESSION_NOT_FOUND.into())
}

//! The status line setup for usage limits, on a machine the monitor reads, when the user asks for
//! it. What changes is the `agent-monitor` crate's `setup`; this module reaches the machine the same
//! way reading does: this PC's files directly on Windows, `sh` everywhere else. The tab status hooks
//! (`hook_setup`) reach the machine through the same functions.
use super::{AgentMonitors, sources::Source};
use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
use agent_monitor::setup::{self, Flavor, Found, Plan, SetupError, Status};
use tauri::State;

pub(super) enum Target {
    /// This PC on Windows: its Claude Code folder.
    #[cfg(windows)]
    Files(std::path::PathBuf),
    Shell(Source),
}

impl Target {
    pub(super) fn flavor(&self) -> Flavor {
        match self {
            #[cfg(windows)]
            Target::Files(_) => Flavor::PowerShell,
            Target::Shell(_) => Flavor::Sh,
        }
    }
}

/// `machine` is a `MachineView` id from `agent_monitor_poll`: `local`, `wsl:<name>` or
/// `ssh:<connection id>`. A WSL distribution must be running already: none is started for this.
pub(super) async fn target(
    state: &AppState,
    monitors: &AgentMonitors,
    machine: &str,
) -> Result<Target> {
    if machine == "local" {
        #[cfg(windows)]
        let local = Target::Files(super::sources::claude_dir()?);
        #[cfg(not(windows))]
        let local = Target::Shell(Source::Local);
        return Ok(local);
    }
    if let Some(name) = machine.strip_prefix("wsl:") {
        let running = monitors.wsl.running().await?;
        if !running.iter().any(|n| n == name) {
            return Err(Msg::NATIVE_AGENT_MONITOR_STATUS_LINE_NOT_RUNNING.into());
        }
        return Ok(Target::Shell(Source::Wsl(name.to_owned())));
    }
    if let Some(id) = machine.strip_prefix("ssh:") {
        return Ok(Target::Shell(Source::Ssh(state.connections.handle(id)?)));
    }
    Err(Msg::NATIVE_AGENT_MONITOR_STATUS_LINE_UNKNOWN_MACHINE.into())
}

pub(super) fn message(error: SetupError) -> String {
    match error {
        SetupError::InvalidSettings => Msg::NATIVE_AGENT_MONITOR_STATUS_LINE_INVALID_SETTINGS,
        SetupError::TooLarge => Msg::NATIVE_AGENT_MONITOR_STATUS_LINE_TOO_LARGE,
        SetupError::UnsupportedPath => Msg::NATIVE_AGENT_MONITOR_STATUS_LINE_UNSUPPORTED_PATH,
        SetupError::NotInstalled => Msg::NATIVE_AGENT_MONITOR_STATUS_LINE_NOT_INSTALLED,
        SetupError::ChangedMeanwhile => Msg::NATIVE_AGENT_MONITOR_STATUS_LINE_CHANGED_MEANWHILE,
        SetupError::ReadFailed => Msg::NATIVE_AGENT_MONITOR_STATUS_LINE_READ_FAILED,
        SetupError::WriteFailed => Msg::NATIVE_AGENT_MONITOR_STATUS_LINE_WRITE_FAILED,
    }
    .into()
}

fn nonce() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

pub(super) async fn probe(target: &Target) -> Result<Found> {
    let script_name = target.flavor().script_name();
    match target {
        #[cfg(windows)]
        Target::Files(dir) => {
            let dir = dir.clone();
            tauri::async_runtime::spawn_blocking(move || setup::local::probe(&dir, script_name))
                .await
                .map_err(|_| message(SetupError::ReadFailed))?
                .map_err(message)
        }
        Target::Shell(source) => {
            let nonce = nonce();
            let output = source
                .run_on_input(setup::shell::probe_script(&nonce, script_name))
                .await?;
            setup::shell::parse_probe(&output, &nonce).map_err(message)
        }
    }
}

pub(super) async fn apply(target: &Target, found: Found, plan: Plan) -> Result<()> {
    match target {
        #[cfg(windows)]
        Target::Files(dir) => {
            let dir = dir.clone();
            tauri::async_runtime::spawn_blocking(move || setup::local::apply(&dir, &found, &plan))
                .await
                .map_err(|_| message(SetupError::WriteFailed))?
                .map_err(message)
        }
        Target::Shell(source) => {
            let nonce = nonce();
            let output = source
                .run_on_input(setup::shell::apply_script(&nonce, &found, &plan))
                .await?;
            setup::shell::parse_apply(&output, &nonce).map_err(message)
        }
    }
}

/// Whether the machine's status line saves the copies the monitor reads, and what setting it up
/// or undoing it would change.
#[tauri::command]
pub async fn agent_monitor_statusline_status(
    state: State<'_, AppState>,
    monitors: State<'_, AgentMonitors>,
    machine: String,
) -> Result<Status> {
    let target = target(&state, &monitors, &machine).await?;
    let found = probe(&target).await?;
    setup::status(&found, target.flavor()).map_err(message)
}

/// Sets the status line up, keeping the earlier command running. Returns the state after it.
#[tauri::command]
pub async fn agent_monitor_statusline_install(
    state: State<'_, AppState>,
    monitors: State<'_, AgentMonitors>,
    machine: String,
) -> Result<Status> {
    change(&state, &monitors, &machine, setup::install).await
}

/// Puts back the status line the setup replaced and removes its files.
#[tauri::command]
pub async fn agent_monitor_statusline_uninstall(
    state: State<'_, AppState>,
    monitors: State<'_, AgentMonitors>,
    machine: String,
) -> Result<Status> {
    change(&state, &monitors, &machine, setup::uninstall).await
}

async fn change(
    state: &AppState,
    monitors: &AgentMonitors,
    machine: &str,
    plan: fn(&Found, Flavor) -> std::result::Result<Plan, SetupError>,
) -> Result<Status> {
    let target = target(state, monitors, machine).await?;
    let flavor = target.flavor();
    let found = probe(&target).await?;
    let planned = plan(&found, flavor).map_err(message)?;
    apply(&target, found, planned).await?;
    let found = probe(&target).await?;
    setup::status(&found, flavor).map_err(message)
}

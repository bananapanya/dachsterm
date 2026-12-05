//! The tab status hooks (AW.1): Claude Code hooks that tell a terminal tab what its agent does.
//! What they are and how a `settings.json` changes is the `agent-monitor` crate's `setup::hooks`.
//! This module sets them up on a machine the user picks, reached the same way as the status line
//! setup, and gives the app's own agent starts the same hooks as a `--settings` argument.
use super::{
    AgentMonitors,
    statusline_setup::{apply, message, probe, target},
};
use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
use agent_monitor::setup::{
    Flavor, Found, Plan, SetupError,
    hooks::{self, HookStatus},
};
use serde::Serialize;
use std::path::Path;
use tauri::State;

fn hook_message(error: SetupError) -> String {
    match error {
        SetupError::NotInstalled => Msg::NATIVE_AGENT_MONITOR_HOOKS_NOT_INSTALLED.into(),
        other => message(other),
    }
}

/// Whether the machine's Claude Code settings have the hooks, and what setting them up changes.
#[tauri::command]
pub async fn agent_hooks_status(
    state: State<'_, AppState>,
    monitors: State<'_, AgentMonitors>,
    machine: String,
) -> Result<HookStatus> {
    let target = target(&state, &monitors, &machine).await?;
    let found = probe(&target).await?;
    hooks::status(&found, target.flavor()).map_err(hook_message)
}

/// Adds the hooks to the machine's `settings.json`, keeping every hook of the user's.
#[tauri::command]
pub async fn agent_hooks_install(
    state: State<'_, AppState>,
    monitors: State<'_, AgentMonitors>,
    machine: String,
) -> Result<HookStatus> {
    change(&state, &monitors, &machine, hooks::install).await
}

/// Removes only the app's hooks from the machine's `settings.json`.
#[tauri::command]
pub async fn agent_hooks_uninstall(
    state: State<'_, AppState>,
    monitors: State<'_, AgentMonitors>,
    machine: String,
) -> Result<HookStatus> {
    change(&state, &monitors, &machine, hooks::uninstall).await
}

async fn change(
    state: &AppState,
    monitors: &AgentMonitors,
    machine: &str,
    plan: fn(&Found, Flavor) -> std::result::Result<Plan, SetupError>,
) -> Result<HookStatus> {
    let target = target(state, monitors, machine).await?;
    let flavor = target.flavor();
    let found = probe(&target).await?;
    let planned = plan(&found, flavor).map_err(hook_message)?;
    if !planned.steps.is_empty() {
        apply(&target, found, planned).await?;
    }
    let found = probe(&target).await?;
    hooks::status(&found, flavor).map_err(hook_message)
}

/// A machine the hooks can be set up on now. `name` is empty for this PC, which the app names.
#[derive(Serialize)]
pub struct HookMachine {
    id: String,
    name: String,
}

/// This PC, the running WSL distributions and the connected SSH sessions: the machines whose
/// setup the settings list. A WSL distribution is never started for this.
#[tauri::command]
pub async fn agent_hooks_machines(
    state: State<'_, AppState>,
    monitors: State<'_, AgentMonitors>,
) -> Result<Vec<HookMachine>> {
    let mut machines = vec![HookMachine {
        id: "local".into(),
        name: String::new(),
    }];
    // A failed list leaves only the machines that answered.
    for name in monitors.wsl.running().await.unwrap_or_default() {
        machines.push(HookMachine {
            id: format!("wsl:{name}"),
            name,
        });
    }
    let mut servers: Vec<HookMachine> = state
        .connections
        .profiles()
        .into_iter()
        .filter(|(id, _, protocol)| protocol == "ssh" && state.connections.handle(id).is_ok())
        .map(|(id, name, _)| HookMachine {
            id: format!("ssh:{id}"),
            name,
        })
        .collect();
    servers.sort_by(|a, b| a.name.cmp(&b.name));
    machines.extend(servers);
    Ok(machines)
}

/// The hooks for an agent the app starts. `file` holds this PC's hooks in the app's data folder, for
/// this PC's shells, whose quoting cannot carry the JSON (Windows PowerShell 5.1 drops the quotes
/// inside an argument); `sh` is the JSON itself, typed for a WSL distribution or a server, where no
/// file is left behind. `powershell` is the Windows form, for the copy example.
#[derive(Serialize)]
pub struct LaunchHooks {
    file: Option<String>,
    sh: String,
    powershell: String,
}

const LAUNCH_FILE: &str = "claude-status-hooks.json";

#[cfg(windows)]
const LOCAL: Flavor = Flavor::PowerShell;
#[cfg(not(windows))]
const LOCAL: Flavor = Flavor::Sh;

/// Writes the file when it is missing or differs; `None` when it cannot be written.
fn launch_file(directory: &Path) -> Option<String> {
    let folder = directory.join("agent-hooks");
    let path = folder.join(LAUNCH_FILE);
    let text = hooks::settings_json(LOCAL);
    if std::fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
        std::fs::create_dir_all(&folder).ok()?;
        let temp = folder.join(format!("{LAUNCH_FILE}.dachsterm-tmp"));
        std::fs::write(&temp, &text).ok()?;
        std::fs::rename(&temp, &path).ok()?;
    }
    path.to_str().map(str::to_owned)
}

#[tauri::command]
pub async fn agent_hooks_launch(state: State<'_, AppState>) -> Result<LaunchHooks> {
    let directory = state.directory.clone();
    let file = tauri::async_runtime::spawn_blocking(move || launch_file(&directory))
        .await
        .ok()
        .flatten();
    Ok(LaunchHooks {
        file,
        sh: hooks::settings_json(Flavor::Sh),
        powershell: hooks::settings_json(Flavor::PowerShell),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_launch_file_is_written_once_and_holds_this_pcs_hooks() {
        let dir = std::env::temp_dir().join(format!("dachsterm-launch-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = launch_file(&dir).unwrap();
        assert!(path.ends_with(LAUNCH_FILE));
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            hooks::settings_json(LOCAL)
        );
        std::fs::write(&path, "stale").unwrap();
        assert_eq!(launch_file(&dir).unwrap(), path);
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            hooks::settings_json(LOCAL)
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

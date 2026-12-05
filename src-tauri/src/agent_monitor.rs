//! Agent monitor (AM): Claude Code sessions on this PC, in its running WSL distributions and on the
//! servers of open SSH tabs. Reading the files and building the views is the `agent-monitor`
//! crate's work; this module only reaches the machines. Reading changes and starts nothing; only
//! the status line setup the user asks for writes (`statusline_setup`).
mod sources;
pub mod statusline_setup;

use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
use agent_monitor::{
    LastUsage, MachineKind, MachineMonitor, MachineView, ReadRequest, SessionView, Snapshot,
};
use serde::Deserialize;
use sources::Source;
pub(crate) use sources::claude_dir;
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::State;

/// More SSH tabs than this in one poll is not a real workspace.
const SSH_MAX: usize = 64;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SshSource {
    connection_id: String,
    label: String,
}

/// Each machine's monitor between polls, and what it showed last.
#[derive(Default)]
pub struct AgentMonitors {
    slots: Mutex<HashMap<String, Slot>>,
    wsl: sources::WslList,
}

struct Slot {
    /// Taken out while a poll reads the machine; a poll meanwhile shows `last`.
    machine: Option<Box<Machine>>,
    view: MachineView,
    last: Vec<SessionView>,
    /// The newest usage numbers the machine's status line copies held, kept while it is read.
    usage: Option<LastUsage>,
}

#[derive(Default)]
struct Machine {
    monitor: MachineMonitor,
    /// Ranges planned at the end of one poll and read at the start of the next.
    pending: Vec<ReadRequest>,
    /// The first transcript ranges were read in the same poll that found the sessions.
    primed: bool,
}

struct Job {
    id: String,
    view: MachineView,
    source: Option<Source>,
}

fn machine_view(id: &str, label: &str, kind: MachineKind, error: Option<String>) -> MachineView {
    MachineView {
        id: id.to_owned(),
        label: label.to_owned(),
        kind,
        error,
        unreadable: 0,
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

#[tauri::command]
pub async fn agent_monitor_poll(
    state: State<'_, AppState>,
    monitors: State<'_, AgentMonitors>,
    ssh: Vec<SshSource>,
    wsl: bool,
) -> Result<Snapshot> {
    if ssh.len() > SSH_MAX {
        return Err(Msg::NATIVE_AGENT_MONITOR_TOO_MANY_SOURCES.into());
    }
    let mut jobs = vec![Job {
        id: "local".into(),
        view: machine_view("local", "", MachineKind::Local, None),
        source: Some(Source::Local),
    }];
    if wsl {
        match monitors.wsl.running().await {
            Ok(names) => jobs.extend(names.into_iter().map(|name| Job {
                id: format!("wsl:{name}"),
                view: machine_view(&format!("wsl:{name}"), &name, MachineKind::Wsl, None),
                source: Some(Source::Wsl(name)),
            })),
            Err(error) => jobs.push(Job {
                id: "wsl".into(),
                view: machine_view("wsl", "WSL", MachineKind::Wsl, Some(error)),
                source: None,
            }),
        }
    }
    for source in ssh {
        let id = format!("ssh:{}", source.connection_id);
        // Two tabs of one connection are one machine.
        if jobs.iter().any(|job| job.id == id) {
            continue;
        }
        let (reader, error) = match state.connections.handle(&source.connection_id) {
            Ok(handle) => (Some(Source::Ssh(handle)), None),
            Err(error) => (None, Some(error)),
        };
        jobs.push(Job {
            view: machine_view(&id, &source.label, MachineKind::Ssh, error),
            id,
            source: reader,
        });
    }
    Ok(poll(&monitors, jobs).await)
}

async fn poll(monitors: &AgentMonitors, jobs: Vec<Job>) -> Snapshot {
    let now = now_ms();
    let mut running = Vec::new();
    {
        let mut slots = monitors.slots.lock().unwrap();
        slots.retain(|id, _| jobs.iter().any(|job| &job.id == id));
        for job in jobs {
            let slot = slots.entry(job.id.clone()).or_insert_with(|| Slot {
                machine: Some(Box::default()),
                view: job.view.clone(),
                last: Vec::new(),
                usage: None,
            });
            slot.view.label = job.view.label;
            slot.view.error = job.view.error;
            if slot.view.error.is_some() {
                slot.last.clear();
            }
            if let Some(source) = job.source
                && let Some(machine) = slot.machine.take()
            {
                let task = tauri::async_runtime::spawn(read(machine, source, job.id.clone(), now));
                running.push((job.id, task));
            }
        }
    }
    let mut done = Vec::new();
    for (id, task) in running {
        done.push((id, task.await));
    }
    let mut slots = monitors.slots.lock().unwrap();
    for (id, result) in done {
        let Some(slot) = slots.get_mut(&id) else {
            continue;
        };
        match result {
            Ok((machine, outcome)) => {
                slot.usage = machine.monitor.last_usage().cloned();
                slot.machine = Some(machine);
                match outcome {
                    Ok((views, unreadable)) => {
                        slot.last = views;
                        slot.view.unreadable = unreadable;
                        slot.view.error = None;
                    }
                    Err(error) => slot.view.error = Some(error),
                }
            }
            // The task panicked: start this machine over next time.
            Err(_) => {
                slot.machine = Some(Box::default());
                slot.view.error = Some(Msg::NATIVE_AGENT_MONITOR_READ_FAILED.into());
            }
        }
    }
    let mut machines: Vec<MachineView> = slots.values().map(|slot| slot.view.clone()).collect();
    machines.sort_by(|a, b| (a.kind as u8, &a.label, &a.id).cmp(&(b.kind as u8, &b.label, &b.id)));
    let sessions = slots
        .values()
        .flat_map(|slot| slot.last.iter().cloned())
        .collect();
    let usage: Vec<LastUsage> = slots
        .values()
        .filter_map(|slot| slot.usage.clone())
        .collect();
    Snapshot::build(now, machines, sessions, &usage)
}

type Outcome = Result<(Vec<SessionView>, u32)>;

/// Reads one machine. The monitor travels with the task and comes back with the result.
async fn read(
    mut machine: Box<Machine>,
    source: Source,
    id: String,
    now: i64,
) -> (Box<Machine>, Outcome) {
    #[cfg(windows)]
    if let Source::Local = source {
        return tauri::async_runtime::spawn_blocking(move || {
            let outcome = sources::read_local(&mut machine.monitor, &id, now);
            (machine, outcome)
        })
        .await
        .unwrap_or_else(|_| {
            (
                Box::default(),
                Err(Msg::NATIVE_AGENT_MONITOR_READ_FAILED.into()),
            )
        });
    }
    let limits = source.limits();
    let outcome = async {
        let pending = std::mem::take(&mut machine.pending);
        let (chunks, discovery) = source.poll(&pending).await?;
        let unreadable = discovery.unreadable;
        machine.monitor.apply(&chunks, limits);
        machine.pending = machine.monitor.plan(discovery, limits, now);
        // A machine first seen shows its transcripts in this poll, not the next.
        if !machine.primed && !machine.pending.is_empty() {
            let (chunks, _) = source.poll_reads(&machine.pending).await?;
            machine.monitor.apply(&chunks, limits);
            machine.pending = machine.monitor.requests(limits);
        }
        machine.primed = true;
        Ok((machine.monitor.views(&id, now), unreadable))
    }
    .await;
    (machine, outcome)
}

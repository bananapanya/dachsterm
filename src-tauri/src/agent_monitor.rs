//! Agent monitor (AM): Claude Code and Codex sessions on this PC, in its running WSL distributions
//! and on the servers of open SSH tabs. Reading the files and building the views is the `agent-monitor`
//! crate's work; this module only reaches the machines. Reading changes and starts nothing; only
//! the status line setup the user asks for writes (`statusline_setup`).
pub mod hook_setup;
pub mod session_scope;
mod sources;
pub mod statusline_setup;
pub mod usage_watch;

use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
use agent_monitor::{
    CodexLimits, Discovery, EndedReader, EndedView, LastUsage, MachineKind, MachineMonitor,
    MachineView, ProcessUse, ReadRequest, SessionView, Snapshot,
};
use serde::Deserialize;
use sources::Source;
pub(crate) use sources::{claude_dir, codex_dir};
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::State;

/// More SSH tabs than this in one poll is not a real workspace.
const SSH_MAX: usize = 64;
/// How long a WSL distribution or a server without a running session is left alone. Reading one
/// starts a shell there, which every two seconds is much for finding nothing again.
const REST_MS: i64 = 10_000;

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
    /// The newest Codex usage limits the machine's rollouts held, likewise.
    codex: Option<CodexLimits>,
    /// The sessions that ended lately, from the last read that listed them.
    ended: Vec<EndedView>,
    /// Not read before this time, unless the ended sessions are asked for too.
    rest_until: i64,
}

/// Until when to leave a machine alone after a read at `now` that found `sessions`. This PC
/// (`far` is false) never rests: a session started here shows at once.
fn rest_after(far: bool, sessions: usize, now: i64) -> i64 {
    if far && sessions == 0 {
        now + REST_MS
    } else {
        0
    }
}

#[derive(Default)]
struct Machine {
    monitor: MachineMonitor,
    /// Ranges planned at the end of one poll and read at the start of the next.
    pending: Vec<ReadRequest>,
    /// The first transcript ranges were read in the same poll that found the sessions.
    primed: bool,
    ended: EndedReader,
    /// The sessions' processes between readings, for the CPU they used in between.
    trees: crate::resources::TreeSampler,
    /// Where this PC's sessions keep their files; only Windows reads them in place.
    #[cfg(windows)]
    places: agent_monitor::fs::Places,
}

/// What reading one machine found.
struct Read {
    views: Vec<SessionView>,
    unreadable: u32,
    /// None when the ended sessions were not asked for this time.
    ended: Option<Vec<EndedView>>,
}

/// Sets each session's process use from `sample`, which measures the trees of the processes it is
/// given. A Claude Code session names its process; a Codex session's is in `codex`, by session.
fn attach_use(
    views: &mut [SessionView],
    codex: &[(String, u32)],
    sample: impl FnOnce(&[u32]) -> Vec<Option<crate::resources::Share>>,
) {
    let roots: Vec<(usize, u32)> = views
        .iter()
        .enumerate()
        .filter_map(|(index, view)| {
            let pid = match view.pid {
                0 => codex.iter().find(|(id, _)| *id == view.session_id)?.1,
                pid => pid,
            };
            Some((index, pid))
        })
        .collect();
    let pids: Vec<u32> = roots.iter().map(|(_, pid)| *pid).collect();
    let shares = if pids.is_empty() {
        Vec::new()
    } else {
        sample(&pids)
    };
    for ((index, _), share) in roots.into_iter().zip(shares) {
        views[index].resources = share.map(|s| ProcessUse {
            cpu: s.cpu,
            memory: s.memory,
            processes: s.processes,
        });
    }
}

/// The sessions running on the machine, Claude Code's and Codex's.
fn live_ids(discovery: &Discovery) -> Vec<String> {
    let claude = discovery.sessions.iter().map(|s| s.file.session_id.clone());
    claude
        .chain(discovery.codex.iter().map(|s| s.id.clone()))
        .collect()
}

struct Job {
    id: String,
    view: MachineView,
    source: Option<Source>,
}

impl AgentMonitors {
    /// The sessions the last read found on a machine, for the agent channel's `peers` (AW.10).
    pub(crate) fn sessions(&self, machine: &str) -> Vec<SessionView> {
        let slots = self.slots.lock().unwrap();
        slots
            .get(machine)
            .map(|s| s.last.clone())
            .unwrap_or_default()
    }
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
    ended: Option<bool>,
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
    Ok(poll(&monitors, jobs, ended.unwrap_or(false)).await)
}

/// `ended`: also list each machine's ended sessions. The screen asks for them when the monitor
/// opens and every half minute, not every poll.
async fn poll(monitors: &AgentMonitors, jobs: Vec<Job>, ended: bool) -> Snapshot {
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
                codex: None,
                ended: Vec::new(),
                rest_until: 0,
            });
            slot.view.label = job.view.label;
            slot.view.error = job.view.error;
            if slot.view.error.is_some() {
                slot.last.clear();
                slot.ended.clear();
            }
            if let Some(source) = job.source
                && (ended || now >= slot.rest_until)
                && let Some(machine) = slot.machine.take()
            {
                let far = !matches!(source, Source::Local);
                let task =
                    tauri::async_runtime::spawn(read(machine, source, job.id.clone(), now, ended));
                running.push((job.id, far, task));
            }
        }
    }
    let mut done = Vec::new();
    for (id, far, task) in running {
        done.push((id, far, task.await));
    }
    let mut slots = monitors.slots.lock().unwrap();
    for (id, far, result) in done {
        let Some(slot) = slots.get_mut(&id) else {
            continue;
        };
        match result {
            Ok((machine, outcome)) => {
                slot.usage = machine.monitor.last_usage().cloned();
                slot.codex = machine.monitor.codex_limits();
                slot.machine = Some(machine);
                match outcome {
                    Ok(read) => {
                        slot.rest_until = rest_after(far, read.views.len(), now);
                        slot.last = read.views;
                        slot.view.unreadable = read.unreadable;
                        slot.view.error = None;
                        if let Some(ended) = read.ended {
                            slot.ended = ended;
                        }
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
    let mut ended: Vec<EndedView> = slots
        .values()
        .flat_map(|slot| slot.ended.iter().cloned())
        .collect();
    ended.sort_by_key(|e| std::cmp::Reverse(e.modified));
    let codex: Vec<CodexLimits> = slots.values().filter_map(|slot| slot.codex).collect();
    let mut snapshot = Snapshot::build(now, machines, sessions, &usage).with_codex(&codex);
    snapshot.ended = ended;
    snapshot
}

type Outcome = Result<Read>;

/// Reads one machine. The monitor travels with the task and comes back with the result.
async fn read(
    mut machine: Box<Machine>,
    source: Source,
    id: String,
    now: i64,
    ended: bool,
) -> (Box<Machine>, Outcome) {
    #[cfg(windows)]
    if let Source::Local = source {
        return tauri::async_runtime::spawn_blocking(move || {
            let mut outcome = sources::read_local(&mut machine, &id, now, ended);
            if let Ok(read) = &mut outcome {
                let processes = crate::resources::processes();
                let codex = crate::local_tab_agents::codex_processes(&processes);
                let trees = &mut machine.trees;
                attach_use(&mut read.views, &codex, |roots| {
                    trees.local(&processes, roots)
                });
            }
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
    let here = matches!(source, Source::Local);
    let outcome = async {
        let pending = std::mem::take(&mut machine.pending);
        let known = ended.then(|| machine.ended.known());
        let (chunks, mut discovery, found) = source.poll(&pending, known.as_deref()).await?;
        let unreadable = discovery.unreadable;
        let listed = discovery.processes.take();
        let codex: Vec<(String, u32)> = discovery
            .codex
            .iter()
            .filter_map(|c| Some((c.id.clone(), c.pid?)))
            .collect();
        let live = live_ids(&discovery);
        machine.monitor.apply(&chunks, limits);
        machine.pending = machine.monitor.plan(discovery, limits, now);
        // A machine first seen shows its transcripts in this poll, not the next.
        if !machine.primed && !machine.pending.is_empty() {
            let (chunks, _) = source.poll_reads(&machine.pending).await?;
            machine.monitor.apply(&chunks, limits);
            machine.pending = machine.monitor.requests(limits);
        }
        machine.primed = true;
        let ended = found.map(|found| {
            let live: Vec<&str> = live.iter().map(String::as_str).collect();
            // The script checked the folders where it read.
            machine.ended.views(&id, found, &live, now, |_| None)
        });
        let mut views = machine.monitor.views(&id, now);
        // This Mac's processes are asked directly; elsewhere the script listed them from `/proc`.
        let trees = &mut machine.trees;
        if here {
            attach_use(&mut views, &codex, |roots| {
                trees.local(&crate::resources::processes(), roots)
            });
        } else if let Some(stats) = &listed {
            attach_use(&mut views, &codex, |roots| trees.listed(stats, roots));
        }
        Ok(Read {
            views,
            unreadable: unreadable + machine.monitor.codex_unreadable(),
            ended,
        })
    }
    .await;
    (machine, outcome)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_far_machine_without_sessions_rests() {
        assert_eq!(rest_after(true, 0, 5_000), 5_000 + REST_MS);
        assert_eq!(rest_after(true, 1, 5_000), 0);
        assert_eq!(rest_after(false, 0, 5_000), 0);
    }
}

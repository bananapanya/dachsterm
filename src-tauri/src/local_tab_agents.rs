//! Which agent runs in each of this PC's local tabs, and what its own files say it is doing (AW.2).
//! A tab whose program reports nothing itself (Claude Code under the system's ConPTY) still shows
//! a state this way. An agent belongs to the tab whose shell it runs under, found by following its
//! parent processes up. WSL tabs are left out: their programs' process IDs are Linux's.
//!
//! Each kind of agent says how it is found ([`Program`]): Claude Code by its session files, whose
//! name is the process ID; Codex by the process holding a session's writer lock (`codex`). Each
//! lists its running processes as [`Running`]; tying them to tabs is the same for all.
mod codex;

use crate::{AppState, resources, storage::Result, ui_text::MessageKey as Msg};
use serde::Serialize;
use std::collections::HashMap;
use tauri::State;

/// This PC's running Codex sessions and the process holding each: the agent monitor's use figures
/// need the process, which Codex's own files do not name.
#[cfg(windows)]
pub(crate) fn codex_processes(processes: &[resources::Process]) -> Vec<(String, u32)> {
    codex::running(processes)
        .into_iter()
        .map(|r| (r.session_id, r.pid))
        .collect()
}

/// More parent steps than this is not a shell's program; it also ends a loop of reused IDs.
const MAX_DEPTH: usize = 16;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Program {
    Claude,
    Codex,
}

/// One agent process running on this PC, before it is tied to a tab.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Running {
    pub program: Program,
    pub pid: u32,
    pub session_id: String,
    pub status: Option<::agent_monitor::Status>,
    pub waiting_for: Option<String>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TabAgent {
    /// The tab's terminal ID.
    pub id: String,
    pub program: Program,
    /// The agent's own session ID, which resuming it takes.
    pub session_id: String,
    /// None when the agent writes no state (Claude Code before 2.1.x).
    pub status: Option<::agent_monitor::Status>,
    pub waiting_for: Option<String>,
}

/// The shell in `shells` that `pid` runs under, by index, and how many parent steps up it is. A
/// process that is not listed has ended. A parent that started after its child holds an ID the
/// system reused, so the chain ends there.
fn shell_of(
    parents: &HashMap<u32, u32>,
    pid: u32,
    shells: &[u32],
    started: &impl Fn(u32) -> Option<i64>,
) -> Option<(usize, usize)> {
    let mut child = pid;
    for depth in 0..MAX_DEPTH {
        let parent = *parents.get(&child)?;
        if parent == child {
            return None;
        }
        if let (Some(parent_start), Some(child_start)) = (started(parent), started(child))
            && parent_start > child_start
        {
            return None;
        }
        if let Some(index) = shells.iter().position(|s| *s == parent) {
            return Some((index, depth));
        }
        child = parent;
    }
    None
}

/// Each shell's agent: the one nearest the shell, since a program it started (a subagent, a
/// nested call) sits further down. Two at the same distance are not told apart, so that tab has
/// none.
fn assign(
    processes: &[resources::Process],
    shells: &[u32],
    running: Vec<Running>,
    started: impl Fn(u32) -> Option<i64>,
) -> Vec<Option<Running>> {
    let parents: HashMap<u32, u32> = processes.iter().map(|p| (p.pid, p.parent)).collect();
    let mut best: Vec<Option<(usize, Option<Running>)>> = vec![None; shells.len()];
    for agent in running {
        let Some((index, depth)) = shell_of(&parents, agent.pid, shells, &started) else {
            continue;
        };
        best[index] = match best[index].take() {
            Some((nearest, kept)) if nearest < depth => Some((nearest, kept)),
            Some((nearest, _)) if nearest == depth => Some((nearest, None)),
            _ => Some((depth, Some(agent))),
        };
    }
    best.into_iter()
        .map(|slot| slot.and_then(|(_, agent)| agent))
        .collect()
}

/// This PC's Claude Code processes, from their session files. A file whose process ID a later
/// process has taken is left out.
fn claude(started: impl Fn(u32) -> Option<i64>) -> Result<Vec<Running>> {
    let files = ::agent_monitor::fs::session_files(&crate::agent_monitor::claude_dir()?);
    Ok(files
        .into_iter()
        .filter(|file| !started(file.pid).is_some_and(|s| file.taken_over(s)))
        .map(|file| Running {
            program: Program::Claude,
            pid: file.pid,
            session_id: file.session_id,
            status: file.status,
            waiting_for: file.waiting_for,
        })
        .collect())
}

fn read(shells: Vec<(String, u32)>) -> Result<Vec<TabAgent>> {
    let processes = resources::processes();
    let mut running = claude(resources::started_ms)?;
    running.extend(codex::running(&processes));
    if running.is_empty() {
        return Ok(Vec::new());
    }
    let pids: Vec<u32> = shells.iter().map(|(_, pid)| *pid).collect();
    let found = assign(&processes, &pids, running, resources::started_ms);
    Ok(shells
        .into_iter()
        .zip(found)
        .filter_map(|((id, _), agent)| {
            let agent = agent?;
            Some(TabAgent {
                id,
                program: agent.program,
                session_id: agent.session_id,
                status: agent.status,
                waiting_for: agent.waiting_for,
            })
        })
        .collect())
}

/// The agent each local tab runs, for the tabs that have one. The screen asks every two seconds
/// while a local tab is open, and not again before an answer.
#[tauri::command]
pub async fn local_tab_agents(state: State<'_, AppState>) -> Result<Vec<TabAgent>> {
    let shells = state.locals.native_shells();
    if shells.is_empty() {
        return Ok(Vec::new());
    }
    tauri::async_runtime::spawn_blocking(move || read(shells))
        .await
        .map_err(|_| Msg::NATIVE_AGENT_MONITOR_READ_FAILED.text())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn process(pid: u32, parent: u32) -> resources::Process {
        resources::Process {
            pid,
            parent,
            name: String::new(),
            owner: None,
        }
    }
    fn agent(pid: u32, session: &str) -> Running {
        Running {
            program: Program::Claude,
            pid,
            session_id: session.into(),
            status: Some(::agent_monitor::Status::Busy),
            waiting_for: None,
        }
    }
    fn session(found: &Option<Running>) -> Option<&str> {
        found.as_ref().map(|a| a.session_id.as_str())
    }

    #[test]
    fn follows_parents_up_to_the_tab_shell() {
        // dachsterm (10) ← powershell (20) ← claude (30); cmd (21) ← cmd.exe /c (31) ← node (41).
        let processes = [
            process(10, 1),
            process(20, 10),
            process(21, 10),
            process(30, 20),
            process(31, 21),
            process(41, 31),
            process(50, 1),
        ];
        let found = assign(
            &processes,
            &[20, 21],
            vec![agent(30, "a"), agent(41, "b"), agent(50, "outside")],
            |_| None,
        );
        assert_eq!(
            found.iter().map(session).collect::<Vec<_>>(),
            [Some("a"), Some("b")]
        );
    }

    #[test]
    fn an_ended_process_belongs_to_no_tab() {
        let processes = [process(20, 10)];
        assert_eq!(
            assign(&processes, &[20], vec![agent(30, "gone")], |_| None),
            [None]
        );
    }

    #[test]
    fn the_agent_nearest_the_shell_wins_and_a_tie_shows_none() {
        // claude (30) started another claude (31) under its own shell tool (40).
        let processes = [
            process(20, 10),
            process(30, 20),
            process(40, 30),
            process(31, 40),
        ];
        let found = assign(
            &processes,
            &[20],
            vec![agent(31, "nested"), agent(30, "outer")],
            |_| None,
        );
        assert_eq!(session(&found[0]), Some("outer"));
        let processes = [process(20, 10), process(30, 20), process(31, 20)];
        let found = assign(
            &processes,
            &[20],
            vec![agent(30, "a"), agent(31, "b")],
            |_| None,
        );
        assert_eq!(session(&found[0]), None);
    }

    #[test]
    fn a_parent_id_reused_after_its_child_started_ends_the_chain() {
        // The real parent of 30 ended; the tab's shell later got its ID.
        let processes = [process(20, 10), process(30, 20)];
        let started = |pid| Some(if pid == 30 { 5 } else { 100 });
        assert_eq!(
            assign(&processes, &[20], vec![agent(30, "old")], started),
            [None]
        );
    }

    #[test]
    fn a_codex_process_is_tied_to_its_tab_by_the_session_it_holds() {
        use codex::{Held, by_process};
        let held = |id: &str, pids: Vec<u32>, modified| Held {
            id: id.into(),
            pids,
            modified,
            status: Some(::agent_monitor::Status::Idle),
        };
        // codex (30) holds its thread and an agent's it started later; the desktop app's codex
        // (60) holds another, and no tab's shell started it.
        let running = by_process(vec![
            held("thread", vec![30], 200),
            held("agent", vec![30], 100),
            held("desktop", vec![60], 300),
        ]);
        assert_eq!(running.len(), 2);
        assert!(running.iter().all(|r| r.program == Program::Codex));
        // powershell (20) ← node (25) ← codex (30); cmd (21) ← claude (31).
        let processes = [
            process(20, 10),
            process(21, 10),
            process(25, 20),
            process(30, 25),
            process(31, 21),
            process(60, 50),
        ];
        let mut all = running;
        all.push(agent(31, "claude"));
        let found = assign(&processes, &[20, 21], all, |_| None);
        assert_eq!(
            found.iter().map(session).collect::<Vec<_>>(),
            [Some("thread"), Some("claude")]
        );
        // Two Codex sessions in one tab, side by side: neither is the tab's.
        let processes = [process(20, 10), process(30, 20), process(31, 20)];
        let two = by_process(vec![held("a", vec![30], 1), held("b", vec![31], 2)]);
        assert_eq!(assign(&processes, &[20], two, |_| None), [None]);
    }

    #[test]
    fn a_loop_of_parents_ends() {
        let processes = [process(30, 31), process(31, 30), process(0, 0)];
        let found = assign(
            &processes,
            &[20],
            vec![agent(30, "a"), agent(0, "b")],
            |_| None,
        );
        assert_eq!(found, [None]);
    }
}

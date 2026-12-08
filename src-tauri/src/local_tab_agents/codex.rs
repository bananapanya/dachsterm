//! This PC's Codex sessions for the tab estimate (AW.2, AW.7). A Codex session runs while a process
//! holds its writer lock, `<codex home>/thread-writer-locks/<id>.lock`; the process that holds it
//! is the one whose parents lead to a tab. The CLI holds its own sessions' locks; the desktop app's
//! sessions are held by its own process, which no tab's shell started. The session's state is the
//! turn its rollout last began or ended: busy between `task_started` and `task_complete`.
use super::{Program, Running};
use crate::resources;
use std::path::{Path, PathBuf};

/// The name a Codex process has in the process list.
fn is_codex(name: &str) -> bool {
    let name = name.rsplit(['/', '\\']).next().unwrap_or(name);
    name.eq_ignore_ascii_case("codex") || name.eq_ignore_ascii_case("codex.exe")
}

/// The running Codex sessions on this PC and the process holding each. Nothing is read while no
/// Codex process runs. A process holding several sessions' locks (a thread and the agents it
/// started) is shown with the one whose rollout was written last.
pub(super) fn running(processes: &[resources::Process]) -> Vec<Running> {
    if !processes.iter().any(|p| is_codex(&p.name)) {
        return Vec::new();
    }
    let Ok(home) = crate::agent_monitor::codex_dir() else {
        return Vec::new();
    };
    let locks = locks(&home);
    let holders = holders(&locks.iter().map(|(_, p)| p.as_path()).collect::<Vec<_>>());
    let held = locks
        .into_iter()
        .zip(holders)
        .filter(|(_, pids)| !pids.is_empty())
        .filter_map(|((id, _), pids)| {
            let (rollout, modified) = ::agent_monitor::fs::codex_rollout(&home, &id)?;
            let status = ::agent_monitor::fs::codex_turn_open(&rollout).map(|open| {
                if open {
                    ::agent_monitor::Status::Busy
                } else {
                    ::agent_monitor::Status::Idle
                }
            });
            Some(Held {
                id,
                pids,
                modified,
                status,
            })
        })
        .collect();
    by_process(held)
}

/// A session whose lock processes hold, with its rollout's last write and turn.
pub(super) struct Held {
    pub id: String,
    pub pids: Vec<u32>,
    pub modified: i64,
    pub status: Option<::agent_monitor::Status>,
}

/// One session per holding process: the one written last.
pub(super) fn by_process(held: Vec<Held>) -> Vec<Running> {
    let mut found: Vec<(Running, i64)> = Vec::new();
    for session in held {
        for &pid in &session.pids {
            let running = Running {
                program: Program::Codex,
                pid,
                session_id: session.id.clone(),
                status: session.status,
                waiting_for: None,
            };
            match found.iter_mut().find(|(r, _)| r.pid == pid) {
                Some(kept) if kept.1 < session.modified => *kept = (running, session.modified),
                Some(_) => {}
                None => found.push((running, session.modified)),
            }
        }
    }
    found.into_iter().map(|(running, _)| running).collect()
}

/// The sessions' lock files: `<id>.lock` only.
fn locks(home: &Path) -> Vec<(String, PathBuf)> {
    let Ok(entries) = std::fs::read_dir(home.join("thread-writer-locks")) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let id = ::agent_monitor::codex::lock_session(name.to_str()?)?.to_owned();
            Some((id, entry.path()))
        })
        .collect()
}

/// The processes that have each file open, in the order of `files`. Windows asks the Restart
/// Manager, which tells this without opening the file in a way that could stand in Codex's way.
#[cfg(windows)]
fn holders(files: &[&Path]) -> Vec<Vec<u32>> {
    files.iter().map(|file| restart_manager(file)).collect()
}

#[cfg(windows)]
fn restart_manager(file: &Path) -> Vec<u32> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::{
        Foundation::{ERROR_MORE_DATA, ERROR_SUCCESS},
        System::RestartManager::{
            CCH_RM_SESSION_KEY, RM_PROCESS_INFO, RmEndSession, RmGetList, RmRegisterResources,
            RmStartSession,
        },
    };
    let wide: Vec<u16> = file.as_os_str().encode_wide().chain([0]).collect();
    let mut session = 0u32;
    let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
    // SAFETY: every pointer is a live local of the size the call is told; the session is ended on
    // every path after it starts.
    unsafe {
        if RmStartSession(&mut session, 0, key.as_mut_ptr()) != ERROR_SUCCESS {
            return Vec::new();
        }
        let names = [wide.as_ptr()];
        let mut pids = Vec::new();
        if RmRegisterResources(
            session,
            1,
            names.as_ptr(),
            0,
            std::ptr::null(),
            0,
            std::ptr::null(),
        ) == ERROR_SUCCESS
        {
            // A lock is held by one process; a few more slots cover a short overlap.
            let mut infos: [RM_PROCESS_INFO; 4] = std::mem::zeroed();
            let mut needed = 0u32;
            let mut count = infos.len() as u32;
            let mut reasons = 0u32;
            let result = RmGetList(
                session,
                &mut needed,
                &mut count,
                infos.as_mut_ptr(),
                &mut reasons,
            );
            if result == ERROR_SUCCESS || result == ERROR_MORE_DATA {
                let shown = (count as usize).min(infos.len());
                pids = infos[..shown]
                    .iter()
                    .map(|info| info.Process.dwProcessId)
                    .collect();
            }
        }
        RmEndSession(session);
        pids
    }
}

/// macOS: `lsof` lists the processes that have the files open. Codex keeps a lock's file open for
/// as long as it holds the lock.
#[cfg(target_os = "macos")]
fn holders(files: &[&Path]) -> Vec<Vec<u32>> {
    if files.is_empty() {
        return Vec::new();
    }
    let output = std::process::Command::new("/usr/sbin/lsof")
        .arg("-Fpn")
        .arg("--")
        .args(files)
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output();
    let text = output
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default();
    lsof_holders(&text, files)
}

/// Neither shipped platform: no tab estimate for Codex.
#[cfg(not(any(windows, target_os = "macos")))]
fn holders(files: &[&Path]) -> Vec<Vec<u32>> {
    vec![Vec::new(); files.len()]
}

/// `lsof -Fpn` output: a `p<pid>` line, then an `n<path>` line per file it has open. The path is the
/// one `lsof` resolved (`/var` comes back as `/private/var`, a linked folder as where it points, and
/// a Korean folder escaped), so a lock is known by its own name: only these locks are asked about.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn lsof_holders(text: &str, files: &[&Path]) -> Vec<Vec<u32>> {
    let mut found = vec![Vec::new(); files.len()];
    let mut pid = None;
    for line in text.lines() {
        if let Some(number) = line.strip_prefix('p') {
            pid = number.parse::<u32>().ok();
        } else if let (Some(path), Some(pid)) = (line.strip_prefix('n'), pid)
            && let Some(index) = files
                .iter()
                .position(|f| f.file_name() == Path::new(path).file_name())
            && !found[index].contains(&pid)
        {
            found[index].push(pid);
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_codex_by_its_process_name() {
        assert!(is_codex("codex.exe"));
        assert!(is_codex("CODEX.EXE"));
        assert!(is_codex("/opt/homebrew/bin/codex"));
        assert!(!is_codex("codex-code-mode-host.exe"));
        assert!(!is_codex("claude.exe"));
    }

    #[test]
    fn reads_which_process_has_which_lock_from_lsof() {
        let a = Path::new("/h/.codex/thread-writer-locks/a.lock");
        let b = Path::new("/h/.codex/thread-writer-locks/b.lock");
        let text = "p100\nf4\nn/h/.codex/thread-writer-locks/a.lock\np200\nn/h/.codex/thread-writer-locks/a.lock\nn/other\n";
        assert_eq!(lsof_holders(text, &[a, b]), [vec![100, 200], vec![]]);
        assert_eq!(lsof_holders("", &[a]), [Vec::<u32>::new()]);
        // A linked folder, named by where it points.
        let text = "p100\nn/private/h/.codex/thread-writer-locks/b.lock\n";
        assert_eq!(lsof_holders(text, &[a, b]), [vec![], vec![100]]);
    }

    /// The Restart Manager names this process for a file it keeps open, and no one for a file
    /// nobody has open.
    #[cfg(windows)]
    #[test]
    fn the_restart_manager_names_the_process_holding_a_lock() {
        let dir = std::env::temp_dir().join(format!("dt-codex-holders-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let held = dir.join("held.lock");
        let free = dir.join("free.lock");
        std::fs::write(&free, "").unwrap();
        let file = std::fs::File::create(&held).unwrap();
        file.try_lock().unwrap();
        let found = holders(&[held.as_path(), free.as_path()]);
        assert_eq!(found, [vec![std::process::id()], vec![]]);
        drop(file);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

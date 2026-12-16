//! Where the monitor reads: this PC's files directly on Windows, and `sh` everywhere else (this
//! Mac, a WSL distribution, an SSH server). Reading never starts a WSL distribution: only the ones
//! already running are listed.
use crate::{remote_exec, ssh::Host, storage::Result, ui_text::MessageKey as Msg};
use agent_monitor::{Chunk, Discovery, FoundEnded, Limits, ReadRequest, protocol};
use russh::client;
use std::{
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const TIMEOUT: Duration = Duration::from_secs(15);
/// This Mac and WSL: local disks, but the bytes still pass through a pipe.
const NEARBY: Limits = Limits {
    initial_window: 8 << 20,
    read_max: 8 << 20,
    poll_max: 32 << 20,
};
/// Room for the discovery records beside the requested ranges.
const OUTPUT_SLACK: u64 = 4 << 20;
/// The setup reads `settings.json` and the record, each at most `SETTINGS_MAX`.
const SETUP_OUTPUT_MAX: usize = 3 * agent_monitor::setup::SETTINGS_MAX;

/// What one poll read: the planned ranges, the running sessions, and the ended sessions' files when
/// they were asked for.
pub type Polled = (Vec<Chunk>, Discovery, Option<Vec<FoundEnded>>);

pub enum Source {
    Local,
    // Only Windows runs a command in it; elsewhere listing WSL fails first.
    Wsl(#[cfg_attr(not(windows), allow(dead_code))] String),
    Ssh(Arc<client::Handle<Host>>),
}

impl Source {
    pub fn limits(&self) -> Limits {
        match self {
            Source::Ssh(_) => Limits::REMOTE,
            _ => NEARBY,
        }
    }

    /// Reads the ranges the last poll planned and lists the sessions, in one run. With `ended`, the
    /// paths whose start is known, the same run lists the ended sessions' files.
    pub async fn poll(&self, pending: &[ReadRequest], ended: Option<&[String]>) -> Result<Polled> {
        let nonce = uuid::Uuid::new_v4().simple().to_string();
        let output = self
            .run(protocol::poll_script(&nonce, pending, ended))
            .await?;
        let bad = |_| String::from(Msg::NATIVE_AGENT_MONITOR_READ_FAILED);
        Ok((
            protocol::parse_chunks(&output, &nonce).map_err(bad)?,
            protocol::parse_discovery(&output, &nonce).map_err(bad)?,
            protocol::parse_ended(&output, &nonce).map_err(bad)?,
        ))
    }

    pub async fn poll_reads(&self, requests: &[ReadRequest]) -> Result<(Vec<Chunk>, ())> {
        let nonce = uuid::Uuid::new_v4().simple().to_string();
        let output = self.run(protocol::read_script(&nonce, requests)).await?;
        let chunks = protocol::parse_chunks(&output, &nonce)
            .map_err(|_| String::from(Msg::NATIVE_AGENT_MONITOR_READ_FAILED))?;
        Ok((chunks, ()))
    }

    /// Runs a script that carries file contents (the status line setup's): on standard input on
    /// every machine, since a server's command line has a length limit.
    pub async fn run_on_input(&self, script: String) -> Result<Vec<u8>> {
        match self {
            Source::Ssh(handle) => {
                let limits = remote_exec::Limits {
                    timeout: TIMEOUT,
                    max_output: SETUP_OUTPUT_MAX,
                };
                remote_exec::run_with_input(handle, "sh -s", script.as_bytes(), limits)
                    .await?
                    .map(|output| output.stdout)
                    .ok_or_else(|| Msg::NATIVE_AGENT_MONITOR_STATUS_LINE_NO_SH.into())
            }
            _ => self.run(script).await,
        }
    }

    pub(super) async fn run(&self, script: String) -> Result<Vec<u8>> {
        let max = self.limits().poll_max + OUTPUT_SLACK;
        match self {
            Source::Ssh(handle) => {
                let limits = remote_exec::Limits {
                    timeout: TIMEOUT,
                    max_output: max as usize,
                };
                Ok(remote_exec::run(handle, &script, limits).await?.stdout)
            }
            #[cfg(windows)]
            Source::Wsl(name) => {
                let mut command = tokio::process::Command::new(wsl_program()?);
                command.args(["--distribution", name, "--exec", "sh", "-s"]);
                run_process(command, script, max).await
            }
            // Only Windows lists WSL distributions.
            #[cfg(not(windows))]
            Source::Wsl(_) => Err(Msg::NATIVE_AGENT_MONITOR_START_FAILED.into()),
            #[cfg(unix)]
            Source::Local => {
                let mut command = tokio::process::Command::new("/bin/sh");
                command.arg("-s");
                run_process(command, script, max).await
            }
            // Windows reads its own files directly (`read_local`).
            #[cfg(windows)]
            Source::Local => Err(Msg::NATIVE_AGENT_MONITOR_READ_FAILED.into()),
        }
    }
}

/// Runs `sh -s` with the script on standard input, which keeps it off the command line.
async fn run_process(
    mut command: tokio::process::Command,
    script: String,
    max: u64,
) -> Result<Vec<u8>> {
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let mut child = command
        .spawn()
        .map_err(|_| Msg::NATIVE_AGENT_MONITOR_START_FAILED.text())?;
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
        return Err(Msg::NATIVE_AGENT_MONITOR_START_FAILED.into());
    };
    let work = async {
        let write = async move {
            // A shell that exits early closes its input; what it printed still counts.
            let _ = stdin.write_all(script.as_bytes()).await;
        };
        let read = async {
            let mut output = Vec::new();
            let _ = stdout.take(max + 1).read_to_end(&mut output).await;
            output
        };
        let ((), output) = tokio::join!(write, read);
        if output.len() as u64 > max {
            return Err(Msg::NATIVE_AGENT_MONITOR_OUTPUT_TOO_LARGE.into());
        }
        let _ = child.wait().await;
        Ok(output)
    };
    tokio::time::timeout(TIMEOUT, work)
        .await
        .map_err(|_| Msg::NATIVE_AGENT_MONITOR_TIMED_OUT.text())?
}

#[cfg(windows)]
fn wsl_program() -> Result<std::path::PathBuf> {
    let root =
        std::env::var_os("SystemRoot").ok_or(Msg::NATIVE_AGENT_MONITOR_START_FAILED.text())?;
    Ok(std::path::PathBuf::from(root)
        .join("System32")
        .join("wsl.exe"))
}

/// The running distributions, asked again at most every half minute.
#[derive(Default)]
pub struct WslList(Mutex<Option<(Instant, Vec<String>)>>);

const WSL_LIST_AGE: Duration = Duration::from_secs(30);

impl WslList {
    pub async fn running(&self) -> Result<Vec<String>> {
        if let Some((at, names)) = &*self.0.lock().unwrap()
            && at.elapsed() < WSL_LIST_AGE
        {
            return Ok(names.clone());
        }
        let names = list_running().await?;
        *self.0.lock().unwrap() = Some((Instant::now(), names.clone()));
        Ok(names)
    }
}

#[cfg(not(windows))]
async fn list_running() -> Result<Vec<String>> {
    Ok(Vec::new())
}

#[cfg(windows)]
async fn list_running() -> Result<Vec<String>> {
    let program = wsl_program()?;
    if !program.is_file() {
        return Ok(Vec::new());
    }
    let mut command = tokio::process::Command::new(program);
    command
        .args(["--list", "--running", "--quiet"])
        .stdin(Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let output = tokio::time::timeout(Duration::from_secs(5), command.output())
        .await
        .map_err(|_| Msg::NATIVE_AGENT_MONITOR_WSL_LIST_FAILED.text())?
        .map_err(|_| Msg::NATIVE_AGENT_MONITOR_WSL_LIST_FAILED.text())?;
    let text = crate::local::decode_wsl(&output.stdout);
    let names: Vec<String> = text
        .trim_start_matches('\u{feff}')
        .lines()
        .map(str::trim)
        .filter(|name| !name.is_empty() && name.len() <= 256 && !name.chars().any(char::is_control))
        .map(str::to_owned)
        .collect();
    // With nothing running, `wsl` prints a sentence and exits with an error code.
    if !output.status.success() {
        return Ok(Vec::new());
    }
    Ok(names)
}

/// This PC on Windows: the files are read in place and the processes asked directly. The ended
/// sessions are listed only when `ended` is given.
#[cfg(windows)]
pub fn read_local(
    machine: &mut super::Machine,
    id: &str,
    now: i64,
    ended: bool,
) -> Result<super::Read> {
    let claude = claude_dir()?;
    let codex = codex_dir()?;
    let mut discovery = agent_monitor::fs::discover(&claude, alive, &mut machine.places);
    discovery.codex = agent_monitor::fs::codex_sessions(&codex);
    let unreadable = discovery.unreadable;
    let live = super::live_ids(&discovery);
    let monitor = &mut machine.monitor;
    let requests = monitor.plan(discovery, Limits::LOCAL, now);
    let chunks = agent_monitor::fs::read(&requests);
    monitor.apply(&chunks, Limits::LOCAL);
    let unreadable = unreadable + monitor.codex_unreadable();
    let ended = ended.then(|| {
        let known = machine.ended.known();
        let mut found = agent_monitor::fs::ended(&claude, now, &known);
        found.extend(agent_monitor::fs::codex_ended(&codex, now, &known));
        let live: Vec<&str> = live.iter().map(String::as_str).collect();
        machine.ended.views(id, found, &live, now, |dir| {
            Some(std::path::Path::new(dir).is_dir())
        })
    });
    Ok(super::Read {
        views: machine.monitor.views(id, now),
        unreadable,
        ended,
    })
}

/// This PC's Claude Code folder: `CLAUDE_CONFIG_DIR`, or `.claude` in the user's folder. Claude
/// Code itself follows the same variable.
pub fn claude_dir() -> Result<std::path::PathBuf> {
    let home = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    Ok(match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) => std::path::PathBuf::from(dir),
        None => std::path::PathBuf::from(
            std::env::var_os(home).ok_or(Msg::NATIVE_AGENT_MONITOR_NO_HOME.text())?,
        )
        .join(".claude"),
    })
}

/// This PC's Codex folder: `CODEX_HOME`, or `.codex` in the user's folder, as Codex itself reads.
pub fn codex_dir() -> Result<std::path::PathBuf> {
    let home = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    Ok(match std::env::var_os("CODEX_HOME") {
        Some(dir) => std::path::PathBuf::from(dir),
        None => std::path::PathBuf::from(
            std::env::var_os(home).ok_or(Msg::NATIVE_AGENT_MONITOR_NO_HOME.text())?,
        )
        .join(".codex"),
    })
}

/// Whether the session's process still runs. A process ID taken over by a later process does not
/// count: that process started after the session did.
#[cfg(windows)]
fn alive(file: &agent_monitor::SessionFile) -> bool {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, FILETIME, STILL_ACTIVE},
        System::Threading::{
            GetExitCodeProcess, GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
        },
    };
    const EPOCH_DIFFERENCE_MS: i64 = 11_644_473_600_000;
    // SAFETY: the handle is checked before use and closed on every path; out pointers are locals.
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, file.pid);
        if handle.is_null() {
            return false;
        }
        let mut code = 0u32;
        let running = GetExitCodeProcess(handle, &mut code) != 0 && code == STILL_ACTIVE as u32;
        let zero = FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        };
        let mut times = [zero; 4];
        let [created, exited, kernel, user] = &mut times;
        let created_ms = (GetProcessTimes(handle, created, exited, kernel, user) != 0).then(|| {
            let ticks =
                (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime);
            (ticks / 10_000) as i64 - EPOCH_DIFFERENCE_MS
        });
        CloseHandle(handle);
        running && !created_ms.is_some_and(|c| file.taken_over(c))
    }
}

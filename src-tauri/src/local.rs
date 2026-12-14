//! Local PTYs do not use SSH credentials or files; explicitly selected input groups may include them.
use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState,
    ssh::{Event, Input},
    storage::Result,
};
use portable_pty::{PtySize, native_pty_system};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::PathBuf,
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{State, ipc::Channel};
use tokio::sync::mpsc;

#[derive(Clone, Serialize)]
pub struct Target {
    pub id: String,
    pub name: String,
    pub kind: String,
    /// How the panel learns this shell's directory: `launch` starts with the hook, `typed`
    /// installs it at the first prompt, `none` means the shell has no supported hook.
    pub follow: String,
    #[serde(skip)]
    pub(crate) program: PathBuf,
    #[serde(skip)]
    pub(crate) args: Vec<String>,
    #[serde(skip)]
    pub(crate) env: Vec<(String, String)>,
}
#[derive(Serialize)]
pub struct Catalog {
    targets: Vec<Target>,
    warning: Option<String>,
}
pub struct Control {
    pub(crate) input: mpsc::Sender<Input>,
    pub(crate) name: String,
    /// The shell's process, for the app's resource view and the agent estimate (AW.2).
    pid: Option<u32>,
    /// A WSL tab: its programs' process IDs are Linux's, which no Windows process list shows.
    wsl: bool,
    killer: Mutex<Box<dyn portable_pty::ChildKiller + Send + Sync>>,
    stopped: AtomicBool,
    exited: AtomicBool,
    ack: (Mutex<u64>, Condvar),
    /// The app's agent for this tab (DX.13), when the setting was on as it opened.
    agent: Option<crate::local_agent::Tab>,
    /// A WSL tab's HTTPS Git credential pipe (DX.14), likewise.
    credentials: Option<crate::git_credential::wsl::Tab>,
}
impl Control {
    pub(crate) fn agent(&self) -> Option<Arc<crate::agent_forward::Agent>> {
        self.agent.as_ref().map(|tab| tab.agent.clone())
    }
    pub(crate) fn credentials(&self) -> Option<&crate::git_credential::wsl::Tab> {
        self.credentials.as_ref()
    }
    pub(crate) fn ready(&self) -> bool {
        !self.stopped.load(Ordering::SeqCst) && !self.exited.load(Ordering::SeqCst)
    }
    fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        // Wake a blocking input worker so cancellation also drops the PTY master.
        let _ = self.input.try_send(Input::Data(Vec::new()));
        self.ack.1.notify_all();
        if let Some(agent) = &self.agent {
            agent.close();
        }
        if let Some(credentials) = &self.credentials {
            credentials.close();
        }
        if !self.exited.load(Ordering::SeqCst) {
            let _ = self.killer.lock().unwrap().kill();
        }
    }
}
#[derive(Default)]
pub struct Locals {
    closing: AtomicBool,
    targets: Mutex<HashMap<String, Target>>,
    entries: Mutex<HashMap<String, Arc<Control>>>,
}
impl Locals {
    pub(crate) fn target(&self, id: &str) -> Result<Target> {
        self.targets
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or(Msg::NATIVE_LOCAL_REFRESH_THE_LOCAL_LIST.into())
    }
    /// Each open tab's ID, name and shell process.
    pub(crate) fn shells(&self) -> Vec<(String, String, u32)> {
        let entries = self.entries.lock().unwrap();
        let live = entries.iter().filter(|(_, c)| c.ready());
        live.filter_map(|(id, c)| Some((id.clone(), c.name.clone(), c.pid?)))
            .collect()
    }
    /// Each open tab's ID and shell process, but WSL's.
    pub(crate) fn native_shells(&self) -> Vec<(String, u32)> {
        let entries = self.entries.lock().unwrap();
        let live = entries.iter().filter(|(_, c)| c.ready() && !c.wsl);
        live.filter_map(|(id, c)| Some((id.clone(), c.pid?)))
            .collect()
    }
    pub fn shutdown(&self) {
        self.closing.store(true, Ordering::SeqCst);
        for c in self.entries.lock().unwrap().values() {
            c.stop();
        }
    }
    pub(crate) fn control(&self, id: &str) -> Result<Arc<Control>> {
        self.entries
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or(Msg::NATIVE_LOCAL_THE_LOCAL_TERMINAL_HAS_BEEN.into())
    }
    pub(crate) fn active(&self) -> Vec<(String, Arc<Control>)> {
        self.entries
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, c)| c.ready())
            .map(|(id, c)| (id.clone(), c.clone()))
            .collect()
    }
}
fn target(id: &str, name: &str, kind: &str, program: PathBuf, args: &[&str]) -> Target {
    Target {
        id: id.into(),
        name: name.into(),
        kind: kind.into(),
        follow: "launch".into(),
        program,
        args: args.iter().map(|s| (*s).into()).collect(),
        env: Vec::new(),
    }
}
#[cfg(test)]
impl Target {
    pub(crate) fn for_test(id: &str, kind: &str) -> Self {
        target(id, id, kind, PathBuf::new(), &[])
    }
}
// ConPTY renders the shell's screen itself, so text typed into a Windows shell cannot be hidden.
// These give the shell its directory hook at launch and change no user configuration. Constrained
// language mode forbids the calls below, and the shell's own prompt must keep working there.
#[cfg(windows)]
const POWERSHELL_FOLLOW: &str = "if($ExecutionContext.SessionState.LanguageMode -eq 'FullLanguage'){$global:__dachsterm_prompt=$function:prompt;function global:prompt{$p=$global:__dachsterm_prompt.Invoke() -join '';[Console]::Write(('{0}]1337;CurrentDir={1}{2}' -f [char]27,$ExecutionContext.SessionState.Path.CurrentFileSystemLocation.ProviderPath,[char]7));$p}}";
// Keeps $? intact for a PS1 that shows the last exit status. __dachsterm_head is the text of
// `branchFunction` in shellHook.ts, and a test there keeps the two equal.
#[cfg(windows)]
const WSL_FOLLOW: &str = r#"__dachsterm_status=$?; __dachsterm_head() { local d=$PWD g= h=; while :; do if [ -f "$d/.git/HEAD" ]; then g=$d/.git; break; elif [ -f "$d/.git" ]; then { read -r h < "$d/.git"; } 2>/dev/null; g=${h#gitdir: }; case $g in /*) ;; *) g=$d/$g;; esac; break; fi; [ -n "$d" ] || break; d=${d%/*}; done; h=; if [ -n "$g" ]; then { read -r h < "$g/HEAD"; } 2>/dev/null; fi; case $h in "ref: refs/heads/"[^.]*) h=${h#ref: refs/heads/};; "ref: "*) h=;; ?*) h=@${h:0:7};; esac; case $h in *[^[:print:]]*) h=;; esac; printf "\033]777;DachsTerm;branch;%s\007" "$h"; }; printf '\033]1337;CurrentDir=%s\007' "$PWD"; __dachsterm_head; printf '\033]133;A\007'; (exit $__dachsterm_status)"#;
#[cfg(windows)]
fn cmd_follow_prompt() -> String {
    let prompt = std::env::var("PROMPT").unwrap_or_else(|_| "$P$G".into());
    format!("prompt $E]1337;CurrentDir=$P$E\\{prompt}")
}
/// `COLORTERM` is set on `wsl.exe` like any local tab, and reaches Linux only through `WSLENV`.
#[cfg(windows)]
const WSL_FORWARD: &str = "PROMPT_COMMAND/u:COLORTERM/u";
#[cfg(windows)]
fn wsl_follow_env() -> Vec<(String, String)> {
    let forwarded = match std::env::var("WSLENV") {
        Ok(existing) if !existing.is_empty() => format!("{existing}:{WSL_FORWARD}"),
        _ => WSL_FORWARD.into(),
    };
    vec![
        ("PROMPT_COMMAND".into(), WSL_FOLLOW.into()),
        ("WSLENV".into(), forwarded),
    ]
}
#[cfg(windows)]
pub(crate) fn decode_wsl(bytes: &[u8]) -> String {
    if bytes.contains(&0) || bytes.starts_with(&[0xff, 0xfe]) {
        String::from_utf16_lossy(
            &bytes
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| u16::from_le_bytes([b[0], b[1]]))
                .collect::<Vec<_>>(),
        )
    } else {
        String::from_utf8_lossy(bytes).into_owned()
    }
}
#[tauri::command]
pub async fn local_targets(state: State<'_, AppState>) -> Result<Catalog> {
    let mut targets = Vec::new();
    #[allow(unused_mut)]
    let mut warning = None;
    #[cfg(windows)]
    {
        let root = PathBuf::from(
            std::env::var_os("SystemRoot")
                .ok_or(Msg::NATIVE_LOCAL_COULD_NOT_FIND_WINDOWS_PATH.text())?,
        );
        let system = root.join("System32");
        if let Some(pf) = std::env::var_os("ProgramFiles") {
            let pwsh = PathBuf::from(pf).join("PowerShell/7/pwsh.exe");
            if pwsh.is_file() {
                targets.push(target(
                    "pwsh",
                    "PowerShell 7",
                    "shell",
                    pwsh,
                    &["-NoLogo", "-NoExit", "-Command", POWERSHELL_FOLLOW],
                ));
            }
        }
        targets.push(target(
            "powershell",
            "Windows PowerShell",
            "shell",
            system.join("WindowsPowerShell/v1.0/powershell.exe"),
            &["-NoLogo", "-NoExit", "-Command", POWERSHELL_FOLLOW],
        ));
        targets.push(target(
            "cmd",
            Msg::NATIVE_LOCAL_COMMAND_PROMPT.text(),
            "shell",
            system.join("cmd.exe"),
            &["/K", &cmd_follow_prompt()],
        ));
        let wsl = system.join("wsl.exe");
        if wsl.is_file() {
            let mut command = tokio::process::Command::new(&wsl);
            command
                .args(["--list", "--quiet"])
                .creation_flags(0x08000000)
                .kill_on_drop(true);
            match tokio::time::timeout(Duration::from_secs(5), command.output()).await {
                Ok(Ok(output)) if output.status.success() => {
                    for name in decode_wsl(&output.stdout)
                        .trim_start_matches('\u{feff}')
                        .lines()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        if name.len() <= 256 && !name.chars().any(char::is_control) {
                            let mut distribution = target(
                                &format!("wsl:{name}"),
                                name,
                                "wsl",
                                wsl.clone(),
                                &["--distribution", name, "--cd", "~"],
                            );
                            distribution.env = wsl_follow_env();
                            targets.push(distribution);
                        }
                    }
                }
                _ => warning = Some(Msg::NATIVE_LOCAL_FAILED_TO_RETRIEVE_WSL_LIST.into()),
            }
        }
    }
    #[cfg(not(windows))]
    {
        // GUI launches may lack SHELL; portable-pty falls back to the user's passwd entry.
        let shell = PathBuf::from(portable_pty::CommandBuilder::new_default_prog().get_shell());
        let name = Msg::NATIVE_LOCAL_DEFAULT_SHELL.format(&[(
            "value1",
            &(shell.file_name().unwrap_or_default().to_string_lossy()),
        )]);
        let supported = matches!(
            shell.file_name().and_then(|n| n.to_str()),
            Some("bash" | "zsh")
        );
        let mut default_shell = target("default-shell", &name, "shell", shell, &["-l"]);
        default_shell.follow = if supported { "typed" } else { "none" }.into();
        targets.push(default_shell);
    }
    targets.retain(|t| t.program.is_file());
    *state.locals.targets.lock().unwrap() =
        targets.iter().map(|t| (t.id.clone(), t.clone())).collect();
    Ok(Catalog { targets, warning })
}
fn size(cols: u16, rows: u16) -> Result<PtySize> {
    if !(2..=1000).contains(&cols) || !(1..=1000).contains(&rows) {
        return Err(Msg::NATIVE_LOCAL_TERMINAL_SIZE_IS_INVALID.into());
    }
    Ok(PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    })
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn local_open(
    state: State<'_, AppState>,
    agent_channel: State<'_, crate::agent_channel::AgentChannel>,
    id: String,
    target_id: String,
    folder: Option<String>,
    // A member of the agent channel (AW.10) whose token this shell starts with.
    channel: Option<String>,
    cols: u16,
    rows: u16,
    on_event: Channel<Event>,
) -> Result<()> {
    let locals = state.locals.clone();
    let logs = state.connections.logs.clone();
    let store = state.store.clone();
    if state.closing.load(Ordering::SeqCst) {
        return Err(Msg::NATIVE_LOCAL_APPLICATION_IS_CLOSING.into());
    }
    uuid::Uuid::parse_str(&id).map_err(|_| Msg::NATIVE_LOCAL_INVALID_TERMINAL_ID.text())?;
    let dimensions = size(cols, rows)?;
    let target = locals
        .targets
        .lock()
        .unwrap()
        .get(&target_id)
        .cloned()
        .ok_or(Msg::NATIVE_LOCAL_REFRESH_THE_LOCAL_LIST_AND.text())?;
    // Checked first: a folder that is gone opens no tab and starts nothing for one.
    let folder = match folder {
        Some(folder) => {
            let target = target.clone();
            let checked = tauri::async_runtime::spawn_blocking(move || {
                crate::local_start::folder(&target, &folder)
            });
            Some(
                checked
                    .await
                    .map_err(|_| Msg::NATIVE_LOCAL_FAILED_TO_PERFORM_LOCAL_TERMINAL.text())??,
            )
        }
        None => None,
    };
    let events = on_event.clone();
    let sink: crate::ssh::Sink = Arc::new(move |e| {
        events
            .send(e)
            .map_err(|_| Msg::NATIVE_LOCAL_TAB_SUBSCRIPTION_ENDED.into())
    });
    let agent = crate::local_agent::start(store.clone(), &target, sink.clone()).await?;
    let (agent_env, agent) = agent.map(|a| (a.env, a.tab)).unzip();
    let mut env: Vec<_> = target
        .env
        .iter()
        .cloned()
        .chain(agent_env.into_iter().flatten())
        .collect();
    if let Some(member) = channel {
        env.extend(crate::agent_channel::commands::local_env(
            &agent_channel,
            &member,
            &id,
        ));
    }
    let credentials = crate::git_credential::wsl::start(store.clone(), &target, &env, sink).await?;
    let credentials = credentials.map(|c| {
        env.extend(c.env);
        c.tab
    });
    tauri::async_runtime::spawn_blocking(move || {
        // Serialize startup with insertion so duplicate IDs cannot orphan a process.
        let mut entries = locals.entries.lock().unwrap();
        if locals.closing.load(Ordering::SeqCst) {
            return Err(Msg::NATIVE_LOCAL_APPLICATION_IS_CLOSING.into());
        }
        if entries.contains_key(&id) || entries.len() >= 32 {
            return Err(Msg::NATIVE_LOCAL_LOCAL_TERMINAL_ID_IS_DUPLICATED.into());
        }
        let pair = native_pty_system()
            .openpty(dimensions)
            .map_err(|_| Msg::NATIVE_LOCAL_FAILED_TO_CREATE_LOCAL_PTY.text())?;
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|_| Msg::NATIVE_LOCAL_FAILED_TO_CREATE_LOCAL_OUTPUT.text())?;
        let mut writer = pair
            .master
            .take_writer()
            .map_err(|_| Msg::NATIVE_LOCAL_FAILED_TO_CREATE_LOCAL_INPUT.text())?;
        let mut child = pair
            .slave
            .spawn_command(crate::local_start::command(
                &target,
                &env,
                folder.as_deref(),
            ))
            .map_err(|_| Msg::NATIVE_LOCAL_FAILED_TO_START_LOCAL_SHELL.text())?;
        drop(pair.slave);
        let (tx, mut rx) = mpsc::channel(16);
        let control = Arc::new(Control {
            input: tx,
            name: target.name.clone(),
            pid: child.process_id(),
            wsl: target.kind == "wsl",
            killer: Mutex::new(child.clone_killer()),
            stopped: AtomicBool::new(false),
            exited: AtomicBool::new(false),
            ack: (Mutex::new(0), Condvar::new()),
            agent,
            credentials,
        });
        logs.register(&id, "utf-8")?;
        crate::session_log::auto_start(
            &logs,
            &store,
            &id,
            &format!("local:{}", target.id),
            &target.name,
        );
        entries.insert(id.clone(), control.clone());
        drop(entries);
        let exit_control = control.clone();
        std::thread::spawn(move || {
            let _ = child.wait();
            exit_control.exited.store(true, Ordering::SeqCst);
            let _ = exit_control.input.try_send(Input::Data(Vec::new()));
        });
        let input_control = control.clone();
        std::thread::spawn(move || {
            while !input_control.stopped.load(Ordering::SeqCst)
                && !input_control.exited.load(Ordering::SeqCst)
            {
                match rx.blocking_recv() {
                    Some(Input::Data(bytes)) => {
                        if writer
                            .write_all(&bytes)
                            .and_then(|_| writer.flush())
                            .is_err()
                        {
                            break;
                        }
                    }
                    Some(Input::Resize(cols, rows)) => {
                        if pair
                            .master
                            .resize(PtySize {
                                cols: cols as u16,
                                rows: rows as u16,
                                pixel_width: 0,
                                pixel_height: 0,
                            })
                            .is_err()
                        {
                            break;
                        }
                    }
                    None => break,
                }
            }
            if !input_control.exited.load(Ordering::SeqCst) {
                input_control.stop();
            }
        });
        if on_event
            .send(Event::State {
                status: "connected".into(),
                message: Msg::NATIVE_LOCAL_LOCAL_SHELL
                    .format(&[("name", &target.name)])
                    .into(),
            })
            .is_err()
        {
            control.stop();
        }
        std::thread::spawn(move || {
            let mut bytes = [0u8; 32768];
            let mut seq = 0;
            loop {
                let n = match reader.read(&mut bytes) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => n,
                };
                // ConPTY close can wait for its output pipe: drain after cancellation
                // while the input worker drops the master, without queueing more IPC.
                if control.stopped.load(Ordering::SeqCst) {
                    continue;
                }
                seq += 1;
                logs.data(&id, &bytes[..n]);
                if on_event
                    .send(Event::Data {
                        seq,
                        bytes: bytes[..n].to_vec(),
                    })
                    .is_err()
                {
                    control.stop();
                    continue;
                }
                // Only one bounded frame is in flight; cancellation wakes an ACK wait.
                let mut ack = control.ack.0.lock().unwrap();
                while *ack < seq && !control.stopped.load(Ordering::SeqCst) {
                    ack = control
                        .ack
                        .1
                        .wait_timeout(ack, Duration::from_millis(200))
                        .unwrap()
                        .0;
                }
            }
            control.stop();
            logs.close(&id);
            locals.entries.lock().unwrap().remove(&id);
            let _ = on_event.send(Event::State {
                status: "closed".into(),
                message: Msg::NATIVE_LOCAL_LOCAL_SHELL_HAS_TERMINATED_OPENING.into(),
            });
        });
        Ok(())
    })
    .await
    .map_err(|_| Msg::NATIVE_LOCAL_FAILED_TO_PERFORM_LOCAL_TERMINAL.text())?
}
#[tauri::command]
pub fn local_input(
    window: tauri::WebviewWindow,
    state: State<AppState>,
    id: String,
    data: String,
    group: bool,
) -> Result<()> {
    if data.len() > 16384 {
        return Err(Msg::NATIVE_LOCAL_INPUT_SIZE_LIMIT_EXCEEDED.into());
    }
    state.locals.control(&id)?;
    state.broadcast.send(
        &state.connections,
        &state.locals,
        &id,
        window.label(),
        &data,
        group,
    )
}
#[tauri::command]
pub fn local_resize(state: State<AppState>, id: String, cols: u16, rows: u16) -> Result<()> {
    size(cols, rows)?;
    state
        .locals
        .control(&id)?
        .input
        .try_send(Input::Resize(cols.into(), rows.into()))
        .map_err(|_| Msg::NATIVE_LOCAL_FAILED_TO_CHANGE_TERMINAL_SIZE.into())
}
#[tauri::command]
pub fn local_ack(state: State<AppState>, id: String, seq: u64) -> Result<()> {
    let c = state.locals.control(&id)?;
    let mut ack = c.ack.0.lock().unwrap();
    if seq == *ack + 1 {
        *ack = seq;
        c.ack.1.notify_all();
    }
    Ok(())
}
#[tauri::command]
pub fn local_close(state: State<AppState>, id: String) {
    if let Ok(c) = state.locals.control(&id) {
        c.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_invalid_dimensions() {
        assert!(size(0, 24).is_err());
        assert!(size(80, 0).is_err());
        assert!(size(80, 24).is_ok());
    }
    /// The variable must reach the program through a real PTY, not only sit on the builder.
    #[cfg(unix)]
    #[test]
    fn local_shell_sees_truecolor() {
        let args = ["-c", "printf '<%s>' \"$COLORTERM\"; sleep 5"];
        let target = target("sh", "sh", "shell", "/bin/sh".into(), &args);
        let pair = native_pty_system().openpty(size(80, 24).unwrap()).unwrap();
        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut child = pair
            .slave
            .spawn_command(crate::local_start::command(&target, &[], None))
            .unwrap();
        // macOS gives no end of file once the shell exits, so the reader stops at the reply.
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut output = String::new();
            let mut buf = [0; 256];
            while let Ok(n @ 1..) = reader.read(&mut buf) {
                output.push_str(&String::from_utf8_lossy(&buf[..n]));
                if output.contains('>') {
                    break;
                }
            }
            let _ = tx.send(output);
        });
        let output = rx.recv_timeout(Duration::from_secs(10));
        child.kill().unwrap();
        assert_eq!(output.as_deref(), Ok("<truecolor>"));
    }
    #[cfg(windows)]
    #[test]
    fn wsl_unicode_names() {
        let bytes: Vec<_> = "Ubuntu\r\n한글 개발\r\n"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        assert_eq!(decode_wsl(&bytes), "Ubuntu\r\n한글 개발\r\n");
        assert_eq!(decode_wsl(b"Ubuntu\n"), "Ubuntu\n");
    }
}

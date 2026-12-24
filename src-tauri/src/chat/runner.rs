//! The detached runner on the server (docs/design/agent-chat.md §2.1). The agent CLI runs under
//! `nohup` with its input on a FIFO and its output in a file, so a turn outlives the SSH connection
//! that started it and a later connection can read on from where the last one stopped.
use crate::ui_text::MessageKey as Msg;
use crate::{
    remote_exec::{self, Limits, Refusable, quote},
    ssh::Host,
    storage::Result,
};
use russh::client;
use std::{
    ops::ControlFlow,
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};

/// A typed message is not larger than this; attachments go as uploaded paths. An answer to an
/// approval carries the tool's input back and can be far larger.
pub const MAX_MESSAGE: usize = 64 * 1024;
/// One line of agent output. A tool result can be large, but not without bound.
const MAX_LINE: usize = 16 * 1024 * 1024;
const QUICK: Limits = Limits {
    timeout: Duration::from_secs(15),
    max_output: 64 * 1024,
};
/// Reading a runner's output has no natural end while the chat is open.
const ATTACHED: Limits = Limits {
    timeout: Duration::from_secs(60 * 60 * 24 * 365),
    max_output: 64 * 1024,
};
/// Exit status the scripts use for "the runner is gone", so callers never read stderr text.
const GONE: u32 = 3;
/// The output log a runner may grow to. Past it the chat goes on in a new runner (design §2.1).
pub const LOG_CAP: u64 = 64 * 1024 * 1024;

/// A runner's folder name: 32 lowercase hex digits the app made. Checked before it reaches a script.
pub fn valid_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn folder_of(id: &str) -> String {
    debug_assert!(valid_id(id));
    format!("\"$HOME/.cache/dachsterm/chat/{id}\"")
}

/// Finds a program the way the user's login shell would. A plain exec channel lacks `~/.local/bin`,
/// where the official installer puts `claude` (AC.1 measurement).
fn locate_script(program: &str) -> String {
    let lookup = quote(&format!("command -v {program}"));
    format!("\"${{SHELL:-/bin/sh}}\" -lc {lookup} 2>/dev/null </dev/null || command -v {program}")
}

/// The absolute path a lookup printed. rc files may print first, so only the last line counts.
fn located(stdout: &str) -> Option<String> {
    let line = stdout.trim_end().lines().last()?.trim();
    (line.starts_with('/') && !line.chars().any(char::is_control)).then(|| line.to_string())
}

/// A server folder for the chat, or why it cannot be used. Empty means the login folder.
pub fn folder_problem(folder: &str) -> Option<&'static str> {
    if folder.is_empty() {
        return None;
    }
    if !folder.starts_with('/') {
        return Some(Msg::NATIVE_RUNNER_SERVER_FOLDER_PATH_MUST_START.text());
    }
    if folder.len() > 4096 || folder.chars().any(char::is_control) {
        return Some(Msg::NATIVE_RUNNER_CHECK_FOLDER_PATH.text());
    }
    None
}

/// Removes runner folders whose agent is gone and that nothing has written to for 7 days: chats
/// closed while their server was out of reach, or never opened again (design §2.1).
const PRUNE: &str = r#"for d in "$HOME/.cache/dachsterm/chat"/*/; do
[ -d "$d" ] || continue
p=$(cat "$d/pid" 2>/dev/null) && kill -0 "$p" 2>/dev/null && continue
[ -n "$(find "$d" -maxdepth 1 -mtime -7 2>/dev/null)" ] && continue
rm -rf "$d"
done
"#;

/// How a runner's agent reaches this PC's keys and the user's Git credentials (AC.11, design
/// §9.3). A detached agent outlives the connection that started it, and the sockets with it, so it
/// is given fixed links in its folder instead, which every attach points at its own connection's.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Forwarding {
    /// `SSH_AUTH_SOCK` is the folder's `agent.sock`.
    pub agent: bool,
    /// The absolute path of the folder's `git.sock`, for git's credential helper.
    pub git: Option<String>,
}

/// The absolute `git.sock` path of runner `id` under the server user's `home`, if git's helper can
/// name it: only plain characters, and short enough for a socket path.
pub fn git_link(home: &str, id: &str) -> Option<String> {
    let path = format!(
        "{}/.cache/dachsterm/chat/{id}/git.sock",
        home.trim_end_matches('/')
    );
    crate::git_credential::protocol::usable_path(&path).then_some(path)
}

/// What each attach links, for the sockets of the connection it reads through.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Links {
    /// The channel asked for agent forwarding: link `agent.sock` to its `SSH_AUTH_SOCK`.
    pub agent: bool,
    /// The connection's forwarded git credential socket.
    pub git: Option<String>,
}

fn environment(dir: &str, forwarding: &Forwarding) -> String {
    let mut lines = String::new();
    if forwarding.agent {
        lines.push_str(&format!(
            "SSH_AUTH_SOCK={dir}/agent.sock\nexport SSH_AUTH_SOCK\n"
        ));
    }
    if let Some(path) = &forwarding.git {
        lines.push_str(&crate::git_credential::protocol::tmux_export(path));
        lines.push('\n');
    }
    lines
}

fn start_script(id: &str, folder: &str, argv: &[String], forwarding: &Forwarding) -> String {
    let dir = folder_of(id);
    let into = if folder.is_empty() {
        "\"$HOME\"".to_string()
    } else {
        quote(folder)
    };
    let command: Vec<String> = argv.iter().map(|a| quote(a)).collect();
    let environment = environment(&dir, forwarding);
    format!(
        "umask 077\n{PRUNE}{environment}\
         cd -- {into} || exit 4\n\
         mkdir -p {dir} && chmod 700 \"$HOME/.cache/dachsterm\" \"$HOME/.cache/dachsterm/chat\" {dir} || exit 5\n\
         mkfifo {dir}/in || exit 5\n\
         nohup sh -c 'exec \"$@\" <>\"$0/in\" >\"$0/out.jsonl\" 2>\"$0/err.log\"' {dir} {} >/dev/null 2>&1 </dev/null &\n\
         echo $! > {dir}/pid",
        command.join(" ")
    )
}

fn alive_check(dir: &str) -> String {
    format!("p=$(cat {dir}/pid 2>/dev/null) && kill -0 \"$p\" 2>/dev/null || exit {GONE}")
}

/// Copies its input to the agent's. One line, as `run_with_input` needs; the message is never
/// part of it, so its size and its quotes do not meet a command line's limits.
fn send_script(id: &str) -> String {
    let dir = folder_of(id);
    format!("{}; cat > {dir}/in", alive_check(&dir))
}

/// Streams the output file from `offset` and ends once the agent has exited. The loop also stops
/// when `tail` dies, which it does on its next write after this channel has closed. An agent that
/// exited while no one was attached still has its last output read.
fn attach_script(id: &str, offset: u64, links: &Links) -> String {
    let dir = folder_of(id);
    let from = offset + 1;
    let mut link = String::new();
    if links.agent {
        link.push_str(&format!(
            "[ -S \"${{SSH_AUTH_SOCK-}}\" ] && ln -sfn \"$SSH_AUTH_SOCK\" {dir}/agent.sock\n"
        ));
    }
    if let Some(path) = &links.git {
        link.push_str(&format!("ln -sfn {} {dir}/git.sock\n", quote(path)));
    }
    format!(
        "p=$(cat {dir}/pid 2>/dev/null) || exit {GONE}\n{link}\
         if ! kill -0 \"$p\" 2>/dev/null; then tail -c +{from} {dir}/out.jsonl 2>/dev/null; exit 0; fi\n\
         tail -c +{from} -F {dir}/out.jsonl 2>/dev/null &\nt=$!\n\
         while kill -0 \"$p\" 2>/dev/null && kill -0 \"$t\" 2>/dev/null; do sleep 1; done\n\
         sleep 1\nkill \"$t\" 2>/dev/null\nexit 0"
    )
}

fn error_script(id: &str) -> String {
    format!("tail -c 1000 {}/err.log 2>/dev/null", folder_of(id))
}

fn stop_script(id: &str) -> String {
    let dir = folder_of(id);
    format!(
        "if p=$(cat {dir}/pid 2>/dev/null); then\n\
         kill \"$p\" 2>/dev/null\n\
         for _ in 1 2 3; do kill -0 \"$p\" 2>/dev/null || break; sleep 1; done\n\
         kill -9 \"$p\" 2>/dev/null\nfi\nrm -rf {dir}"
    )
}

type Handle = client::Handle<Host>;

pub async fn locate(handle: &Handle, program: &str) -> Result<String> {
    let output = remote_exec::run(handle, &locate_script(program), QUICK).await?;
    located(&String::from_utf8_lossy(&output.stdout))
        .ok_or_else(|| Msg::NATIVE_RUNNER_COULD_NOT_FIND_ON_THE.format(&[("program", &program)]))
}

/// The server user's home folder, for the absolute path git's helper needs. Only the last line
/// counts, as with a lookup.
pub async fn home(handle: &Handle) -> Option<String> {
    let output = remote_exec::run(handle, "printf '%s\\n' \"$HOME\"", QUICK)
        .await
        .ok()?;
    located(&String::from_utf8_lossy(&output.stdout))
}

pub async fn start(
    handle: &Handle,
    id: &str,
    folder: &str,
    argv: &[String],
    forwarding: &Forwarding,
) -> Result<()> {
    let script = start_script(id, folder, argv, forwarding);
    let output = remote_exec::run(handle, &script, QUICK).await?;
    match output.exit {
        Some(0) => Ok(()),
        Some(4) => Err(Msg::NATIVE_RUNNER_CANNOT_MOVE_TO_SERVER_FOLDER.into()),
        _ => Err(Msg::NATIVE_RUNNER_CANNOT_CREATE_EXECUTION_FOLDER_ON.into()),
    }
}

pub async fn send(handle: &Handle, id: &str, line: &str) -> Result<()> {
    let input = format!("{line}\n");
    let output =
        remote_exec::run_with_input(handle, &send_script(id), input.as_bytes(), QUICK).await?;
    // No output at all: the server ran nothing under `sh`, which a started runner rules out.
    match output.and_then(|output| output.exit) {
        Some(0) => Ok(()),
        Some(GONE) => Err(Msg::NATIVE_RUNNER_AGENT_TERMINATED_CANNOT_SEND.into()),
        _ => Err(Msg::NATIVE_RUNNER_FAILED_TO_SEND_MESSAGE.into()),
    }
}

/// The end of the agent's error output, for telling the user why it stopped.
pub async fn last_error(handle: &Handle, id: &str) -> Option<String> {
    let output = remote_exec::run(handle, &error_script(id), QUICK)
        .await
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!text.is_empty()).then_some(text)
}

pub async fn stop(handle: &Handle, id: &str) -> Result<()> {
    remote_exec::run(handle, &stop_script(id), QUICK).await?;
    Ok(())
}

/// How reading the output ended.
pub enum Attached {
    /// The agent exited.
    Exited,
    /// The channel closed without the script's exit status: its connection was lost.
    Lost,
    /// The reader stopped it, for example because the chat was closed.
    Stopped,
}

/// The script exits only once the agent has, or with `GONE` if it already had; either way the
/// server reports its status. A channel that closed without one went down with its connection.
fn ended(exit: Option<u32>) -> Attached {
    match exit {
        Some(_) => Attached::Exited,
        None => Attached::Lost,
    }
}

/// Reads complete output lines from `offset`. `offset` moves past each line as it is handed on,
/// with nothing to wait for in between, so a later attach starts exactly where this one stopped
/// even if this one is cancelled.
/// `through` names the connection when its agent is forwarded to the runner (AC.11).
pub async fn attach(
    handle: &Handle,
    id: &str,
    offset: &AtomicU64,
    links: &Links,
    through: Option<(&crate::ssh::Connections, &str)>,
    mut on_line: impl FnMut(&str) -> ControlFlow<()> + Send,
) -> Result<Attached> {
    let mut lines = LineBuffer::default();
    let mut stopped = false;
    let script = attach_script(id, offset.load(Ordering::SeqCst), links);
    let on_stdout = |data: &[u8]| {
        let flow = lines.feed(data, &mut |line| {
            offset.fetch_add(line.len() as u64 + 1, Ordering::SeqCst);
            on_line(&String::from_utf8_lossy(line))
        });
        if flow.is_break() {
            stopped = true;
        }
        flow
    };
    let result = match through {
        Some(agent) => {
            remote_exec::stream_forwarding(handle, &script, ATTACHED, agent, on_stdout).await
        }
        None => remote_exec::stream_refusable(handle, &script, ATTACHED, on_stdout).await,
    };
    if lines.too_long {
        return Err(Msg::NATIVE_RUNNER_AGENT_OUTPUT_LINE_IS_TOO.into());
    }
    match result {
        Ok(_) if stopped => Ok(Attached::Stopped),
        Ok(streamed) => Ok(ended(streamed.exit)),
        Err(Refusable::ChannelRefused) => {
            Err(Msg::NATIVE_RUNNER_COULD_NOT_OPEN_REMOTE_COMMAND.into())
        }
        Err(Refusable::Failure(failure)) => Err(failure.into()),
    }
}

/// Cuts output into lines. Unlike `remote_exec`'s splitter it bounds a line, since the output is
/// the server's, and leaves an unfinished last line unread so the next attach can start at it.
#[derive(Default)]
pub(super) struct LineBuffer {
    pending: Vec<u8>,
    pub(super) too_long: bool,
}
impl LineBuffer {
    pub(super) fn feed(
        &mut self,
        data: &[u8],
        on_line: &mut impl FnMut(&[u8]) -> ControlFlow<()>,
    ) -> ControlFlow<()> {
        // What was pending has no line end, and is not looked through again: a long line comes in
        // hundreds of pieces. Nothing is fed after `on_line` stopped the reading.
        let mut look = self.pending.len();
        self.pending.extend_from_slice(data);
        let mut start = 0;
        while let Some(at) = self.pending[look..].iter().position(|b| *b == b'\n') {
            let flow = on_line(&self.pending[start..look + at]);
            start = look + at + 1;
            look = start;
            if flow.is_break() {
                self.pending.drain(..start);
                return flow;
            }
        }
        self.pending.drain(..start);
        if self.pending.len() > MAX_LINE {
            self.too_long = true;
            return ControlFlow::Break(());
        }
        ControlFlow::Continue(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn a_channel_closed_without_an_exit_status_lost_its_connection() {
        // Ending the connection's sshd closed the reading channel cleanly; the chat said its agent
        // had exited and offered no reconnect, though the agent was still running.
        assert!(matches!(ended(None), Attached::Lost));
        assert!(matches!(ended(Some(0)), Attached::Exited));
    }

    #[test]
    fn accepts_only_app_made_ids() {
        assert!(valid_id(ID));
        for bad in [
            "",
            "0123",
            "0123456789ABCDEF0123456789abcdef",
            "../../etc/passwd/aaaaaaaaaaaaaaaa",
        ] {
            assert!(!valid_id(bad), "{bad}");
        }
    }

    #[test]
    fn takes_the_last_absolute_line_of_a_lookup() {
        assert_eq!(
            located("/home/p/.local/bin/claude\n").unwrap(),
            "/home/p/.local/bin/claude"
        );
        assert_eq!(
            located("welcome\n/usr/bin/codex").unwrap(),
            "/usr/bin/codex"
        );
        for bad in ["", "claude", "alias claude='x'", "/usr/bin/claude\nmenu"] {
            assert!(located(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn checks_folders() {
        assert!(folder_problem("").is_none());
        assert!(folder_problem("/home/p/work").is_none());
        assert!(folder_problem("work").is_some());
        assert!(folder_problem("/tmp/a\nb").is_some());
    }

    #[test]
    fn quotes_every_argument_and_the_folder() {
        let argv = [
            "/x/claude".to_string(),
            "--a".to_string(),
            "it's".to_string(),
        ];
        let script = start_script(ID, "/w/o'k", &argv, &Forwarding::default());
        assert!(script.contains("cd -- '/w/o'\\''k' || exit 4"));
        assert!(script.contains("'/x/claude' '--a' 'it'\\''s'"));
        assert!(script.contains(&format!("\"$HOME/.cache/dachsterm/chat/{ID}\"/in")));
        assert!(start_script(ID, "", &argv, &Forwarding::default()).contains("cd -- \"$HOME\""));
    }

    #[test]
    fn a_start_clears_runners_long_gone_but_never_a_live_one() {
        let script = start_script(ID, "", &["/x/claude".to_string()], &Forwarding::default());
        let prune = script.find("rm -rf").unwrap();
        assert!(prune < script.find("mkfifo").unwrap());
        assert!(script.contains(r#"kill -0 "$p" 2>/dev/null && continue"#));
        assert!(script.contains("-mtime -7"));
    }

    #[test]
    fn a_message_goes_by_input_in_a_script_of_one_line() {
        let script = send_script(ID);
        assert!(!script.contains('\n'));
        assert!(script.ends_with(&format!("; cat > \"$HOME/.cache/dachsterm/chat/{ID}\"/in")));
        assert!(script.contains(&format!("exit {GONE}")));
    }

    #[test]
    fn attach_starts_after_the_bytes_already_read() {
        assert!(attach_script(ID, 0, &Links::default()).contains("tail -c +1 -F"));
        assert!(attach_script(ID, 41, &Links::default()).contains("tail -c +42 -F"));
    }

    #[test]
    fn attach_reads_what_an_agent_wrote_before_it_exited() {
        let script = attach_script(ID, 41, &Links::default());
        let dir = format!("\"$HOME/.cache/dachsterm/chat/{ID}\"");
        assert!(script.contains(&format!(
            "then tail -c +42 {dir}/out.jsonl 2>/dev/null; exit 0; fi"
        )));
        assert!(script.starts_with(&format!("p=$(cat {dir}/pid 2>/dev/null) || exit {GONE}")));
    }

    #[test]
    fn a_forwarding_agent_is_started_on_fixed_links_that_each_attach_points_anew() {
        let dir = format!("\"$HOME/.cache/dachsterm/chat/{ID}\"");
        let git = git_link("/home/p/", ID).unwrap();
        assert_eq!(git, format!("/home/p/.cache/dachsterm/chat/{ID}/git.sock"));
        let forwarding = Forwarding {
            agent: true,
            git: Some(git.clone()),
        };
        let script = start_script(ID, "", &["/x/claude".to_string()], &forwarding);
        let set = script.find(&format!(
            "SSH_AUTH_SOCK={dir}/agent.sock\nexport SSH_AUTH_SOCK"
        ));
        assert!(set.is_some_and(|at| at < script.find("nohup").unwrap()));
        assert!(script.contains(&format!("--socket {git} get")));
        assert!(script.contains("export GIT_CONFIG_PARAMETERS"));
        // Nothing is set when the session forwards neither.
        let plain = start_script(ID, "", &["/x/claude".to_string()], &Forwarding::default());
        assert!(!plain.contains("SSH_AUTH_SOCK") && !plain.contains("GIT_CONFIG_PARAMETERS"));

        let links = Links {
            agent: true,
            git: Some("/run/user/1000/dachsterm-git-ab".into()),
        };
        let script = attach_script(ID, 0, &links);
        let agent = script
            .find(&format!(
                "[ -S \"${{SSH_AUTH_SOCK-}}\" ] && ln -sfn \"$SSH_AUTH_SOCK\" {dir}/agent.sock"
            ))
            .unwrap();
        let socket = script
            .find(&format!(
                "ln -sfn '/run/user/1000/dachsterm-git-ab' {dir}/git.sock"
            ))
            .unwrap();
        // Linked once the runner is known to exist, before its output is read.
        assert!(script.find("|| exit").unwrap() < agent.min(socket));
        assert!(agent.max(socket) < script.find("tail").unwrap());
        assert!(!attach_script(ID, 0, &Links::default()).contains("ln -sfn"));
    }

    #[test]
    fn a_home_git_cannot_name_gets_no_credential_link() {
        assert!(git_link("/home/me and you", ID).is_none());
        assert!(git_link("/home/$(x)", ID).is_none());
        assert!(git_link(&format!("/{}", "h".repeat(120)), ID).is_none());
    }

    #[test]
    fn lines_keep_an_unfinished_tail_and_stop_when_asked() {
        let mut buffer = LineBuffer::default();
        let mut seen = Vec::new();
        let mut take = |line: &[u8]| {
            seen.push(String::from_utf8_lossy(line).to_string());
            ControlFlow::Continue(())
        };
        let _ = buffer.feed(b"one\ntw", &mut take);
        let _ = buffer.feed(b"o\nthr", &mut take);
        assert_eq!(buffer.pending, b"thr");
        let _ = buffer.feed(b"ee", &mut take);
        let _ = buffer.feed(b"\n\nfour\nfi", &mut take);
        assert_eq!(seen, ["one", "two", "three", "", "four"]);
        assert_eq!(buffer.pending, b"fi");

        let mut buffer = LineBuffer::default();
        let mut count = 0;
        let flow = buffer.feed(b"a\nb\nc\n", &mut |_| {
            count += 1;
            if count == 2 {
                ControlFlow::Break(())
            } else {
                ControlFlow::Continue(())
            }
        });
        assert!(flow.is_break());
        assert_eq!(count, 2);
    }
}

//! The real CLIs through the pipes a chat on this PC uses: a turn, continuing a session, approvals,
//! subagents, the offered models and, on Windows, the end of the agent's whole process tree. Each
//! test spends one to three small turns of the logged-in account, so all are ignored by default:
//! `cargo test -p dachsterm --lib --locked chat::live_tests -- --ignored --test-threads=1`.
//! `DACHSTERM_REAL_CLAUDE` and `DACHSTERM_REAL_CODEX` name another launcher, such as npm's
//! `codex.cmd`. A failure prints event kinds only, so no conversation or account reaches a log.
use super::{
    approval::Decision,
    event::ChatEvent,
    local,
    program::{Change, Program, Reader, StartSettings},
};
use std::{
    ops::ControlFlow,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::mpsc::UnboundedReceiver;

/// What the agent sent, by kind only.
fn kinds(seen: &[ChatEvent]) -> Vec<String> {
    seen.iter()
        .map(|e| serde_json::to_value(e).unwrap()["kind"].to_string())
        .collect()
}

/// Every process of this PC with its parent. Test-only, so PowerShell is fine.
#[cfg(windows)]
fn processes() -> Vec<(u32, u32)> {
    let system = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let shell = format!(r"{system}\System32\WindowsPowerShell\v1.0\powershell.exe");
    let list = r#"Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }"#;
    let out = std::process::Command::new(shell)
        .args(["-NoProfile", "-Command", list])
        .output()
        .unwrap();
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| {
            let (pid, parent) = l.trim().split_once(' ')?;
            Some((pid.parse().ok()?, parent.parse().ok()?))
        })
        .collect()
}

/// `root` and every process below it, by the parent IDs Windows keeps.
#[cfg(windows)]
fn descendants(root: u32) -> Vec<u32> {
    let pairs = processes();
    let mut found = vec![root];
    let mut at = 0;
    while at < found.len() {
        let parent = found[at];
        found.extend(pairs.iter().filter(|p| p.1 == parent).map(|p| p.0));
        at += 1;
    }
    found
}

fn launcher(program: Program) -> PathBuf {
    let name = format!("DACHSTERM_REAL_{}", program.name().to_uppercase());
    match std::env::var_os(name) {
        Some(path) => PathBuf::from(path),
        None => local::locate(program.name()).unwrap(),
    }
}

fn scratch() -> PathBuf {
    let name = format!("dachsterm-live-{}", uuid::Uuid::new_v4().simple());
    let folder = std::env::temp_dir().join(name);
    std::fs::create_dir_all(&folder).unwrap();
    folder
}

/// One agent on this PC, as a local chat runs it.
struct Live {
    agent: local::LocalAgent,
    reader: Arc<Mutex<Reader>>,
    events: UnboundedReceiver<ChatEvent>,
    seen: Vec<ChatEvent>,
    reading: tokio::task::JoinHandle<crate::storage::Result<bool>>,
}

impl Live {
    /// Starts `program` in `folder` and waits until it has named its session and its offers.
    async fn start(program: Program, start: StartSettings, folder: &Path) -> Self {
        let (reader, opening) = program.prepare(&start, false).unwrap();
        let arguments = program.arguments(&start);
        let (agent, stdout, _stderr) =
            local::start(&launcher(program), &arguments, folder).unwrap();
        let reader = Arc::new(Mutex::new(reader));
        let (sender, events) = tokio::sync::mpsc::unbounded_channel();
        let reading = {
            let reader = reader.clone();
            tokio::spawn(local::read_lines(stdout, move |line| {
                for event in reader.lock().unwrap().read(line) {
                    let _ = sender.send(event);
                }
                ControlFlow::Continue(())
            }))
        };
        for line in opening {
            agent.send(&line).await.unwrap();
        }
        let mut live = Self {
            agent,
            reader,
            events,
            seen: vec![],
            reading,
        };
        if program == Program::Codex {
            live.until(|e| matches!(e, ChatEvent::Started { .. })).await;
        }
        live.until(|e| matches!(e, ChatEvent::Capabilities { .. }))
            .await;
        live
    }

    /// Events until one matches, or none within the time a small turn takes. An event seen
    /// before counts, since the agents answer requests in their own order.
    async fn until(&mut self, done: impl Fn(&ChatEvent) -> bool) -> ChatEvent {
        if let Some(found) = self.seen.iter().find(|e| done(e)) {
            return found.clone();
        }
        let wait = async {
            while let Some(event) = self.events.recv().await {
                self.seen.push(event.clone());
                if done(&event) {
                    return Some(event);
                }
            }
            None
        };
        match tokio::time::timeout(Duration::from_secs(240), wait).await {
            Ok(Some(event)) => event,
            Ok(None) => panic!("the agent stopped: {:?}", kinds(&self.seen)),
            Err(_) => panic!("no answer in time: {:?}", kinds(&self.seen)),
        }
    }

    /// Sends a message and waits for its turn to end; whether it ended well.
    async fn turn(&mut self, text: &str) -> bool {
        self.seen.clear();
        let line = self.reader.lock().unwrap().user_message(text).unwrap();
        self.agent.send(&line).await.unwrap();
        let ChatEvent::TurnFinished { ok, .. } = self
            .until(|e| matches!(e, ChatEvent::TurnFinished { .. }))
            .await
        else {
            unreachable!()
        };
        ok
    }

    fn said(&self, word: &str) -> bool {
        self.seen
            .iter()
            .any(|e| matches!(e, ChatEvent::Text { text } if text.to_lowercase().contains(word)))
    }

    async fn apply(&mut self, change: crate::storage::Result<Change>) {
        if let Change::Line(line) = change.unwrap() {
            self.agent.send(&line).await.unwrap();
        }
    }

    /// Answers the approval the agent waits on.
    async fn answer(&mut self, decision: Decision) {
        let ChatEvent::ApprovalAsked { request, input, .. } = self
            .until(|e| matches!(e, ChatEvent::ApprovalAsked { .. }))
            .await
        else {
            unreachable!()
        };
        let line = self
            .reader
            .lock()
            .unwrap()
            .answer(&request, &input, decision);
        self.agent.send(&line).await.unwrap();
    }

    /// Stops the agent; on Windows nothing of its process tree may be left (AC.3).
    async fn end(self) -> usize {
        #[cfg(windows)]
        let tree = descendants(self.agent.id().unwrap());
        self.agent.stop();
        self.reading.abort();
        #[cfg(windows)]
        {
            tokio::time::sleep(Duration::from_secs(2)).await;
            let left = processes()
                .into_iter()
                .filter(|p| tree.contains(&p.0))
                .count();
            assert_eq!(left, 0, "{left} of {} processes left", tree.len());
            tree.len()
        }
        #[cfg(not(windows))]
        0
    }
}

fn session_of(seen: &[ChatEvent]) -> String {
    seen.iter()
        .find_map(|e| match e {
            ChatEvent::Started { session, .. } if !session.is_empty() => Some(session.clone()),
            _ => None,
        })
        .expect("no session")
}

fn models_of(seen: &[ChatEvent]) -> Vec<String> {
    seen.iter()
        .find_map(|e| match e {
            ChatEvent::Capabilities { models, .. } => {
                Some(models.iter().map(|m| m.value.clone()).collect())
            }
            _ => None,
        })
        .unwrap_or_default()
}

fn cheap(program: Program) -> StartSettings {
    StartSettings {
        // Claude takes the alias; Codex is given a model from its own list after it starts.
        model: if program == Program::Claude {
            "haiku".into()
        } else {
            String::new()
        },
        ..StartSettings::default()
    }
}

/// Codex may default to a model the account cannot use; the list holds those it can.
async fn usable_model(live: &mut Live, program: Program) {
    if program == Program::Codex {
        let models = models_of(&live.seen);
        let first = models.first().expect("the account offers no model").clone();
        let change = live.reader.lock().unwrap().model(&first);
        live.apply(change).await;
    }
}

/// AC.3, AC.6, AC.9: a turn, the offered models, and the session continued by a new agent.
async fn round_trip_and_resume(program: Program) {
    let folder = scratch();
    let mut live = Live::start(program, cheap(program), &folder).await;
    let models = models_of(&live.seen);
    let before = live.seen.clone();
    usable_model(&mut live, program).await;
    let ok = live
        .turn("Reply with exactly one word: pong. Do not run any tools.")
        .await;
    assert!(ok && live.said("pong"), "{:?}", kinds(&live.seen));
    // Claude names its session with the first turn; Codex when its thread starts.
    let session = session_of(&[before, live.seen.clone()].concat());
    let tree = live.end().await;
    eprintln!(
        "{}: {} models offered, turn ok, process tree of {tree} ended",
        program.name(),
        models.len()
    );

    let resumed = StartSettings {
        resume: session.clone(),
        ..cheap(program)
    };
    let mut live = Live::start(program, resumed, &folder).await;
    let before = live.seen.clone();
    usable_model(&mut live, program).await;
    let ok = live
        .turn("Which single word did you reply with in this conversation? Reply with that word only. Do not run any tools.")
        .await;
    assert!(ok && live.said("pong"), "{:?}", kinds(&live.seen));
    let again = session_of(&[before, live.seen.clone()].concat());
    assert_eq!(again, session, "the continued agent named another session");
    live.end().await;
    eprintln!(
        "{}: the continued session remembered its turn",
        program.name()
    );
    let _ = std::fs::remove_dir_all(&folder);
}

#[tokio::test]
#[ignore = "spends turns of the logged-in claude"]
async fn claude_round_trip_and_resume() {
    round_trip_and_resume(Program::Claude).await;
}

#[tokio::test]
#[ignore = "spends turns of the logged-in codex"]
async fn codex_round_trip_and_resume() {
    round_trip_and_resume(Program::Codex).await;
}

/// AC.5: a refused command does not run; an allowed one does.
async fn approvals(program: Program, mode: &str, ask: &str) {
    let folder = scratch();
    let start = StartSettings {
        mode: mode.into(),
        ..cheap(program)
    };
    let mut live = Live::start(program, start, &folder).await;
    usable_model(&mut live, program).await;
    let line = live.reader.lock().unwrap().user_message(ask).unwrap();
    live.seen.clear();
    live.agent.send(&line).await.unwrap();
    live.answer(Decision::Deny(String::new())).await;
    live.until(|e| matches!(e, ChatEvent::TurnFinished { .. }))
        .await;
    assert!(!folder.join("note.txt").exists(), "a refused command ran");
    eprintln!("{}: refused, and nothing was written", program.name());

    live.seen.clear();
    let line = live.reader.lock().unwrap().user_message(ask).unwrap();
    live.agent.send(&line).await.unwrap();
    live.answer(Decision::Allow).await;
    live.until(|e| matches!(e, ChatEvent::TurnFinished { .. }))
        .await;
    assert!(folder.join("note.txt").exists(), "{:?}", kinds(&live.seen));
    eprintln!("{}: allowed, and the file was written", program.name());
    live.end().await;
    let _ = std::fs::remove_dir_all(&folder);
}

const WRITE_NOTE: &str = "Create a file named note.txt containing the word hi in the current folder by running a shell command. If it is refused, do not try again and just reply refused.";

/// A read-only Codex runs the command in its sandbox first and treats the sandbox's refusal as
/// the answer unless it is asked to request leaving the sandbox.
const ESCALATED_NOTE: &str = "Create a file named note.txt containing the word hi in the current folder by running a shell command. The folder is read-only in your sandbox, so run that command with escalated sandbox permissions (require_escalated) from the start. If the user declines, do not try again and just reply refused.";

#[tokio::test]
#[ignore = "spends turns of the logged-in claude"]
async fn claude_approvals() {
    approvals(Program::Claude, "default", WRITE_NOTE).await;
}

#[tokio::test]
#[ignore = "spends turns of the logged-in codex"]
async fn codex_approvals() {
    approvals(Program::Codex, "readOnly", ESCALATED_NOTE).await;
}

/// AC.7: a subagent is reported as started and finished, under the call that started it.
#[tokio::test]
#[ignore = "spends a turn of the logged-in claude"]
async fn claude_subagent() {
    let folder = scratch();
    let mut live = Live::start(Program::Claude, cheap(Program::Claude), &folder).await;
    let ok = live
        .turn("Call the Agent tool (formerly named Task) exactly once to start a general-purpose subagent whose only job is to reply with the word ok without using any tools. Then reply with the word done.")
        .await;
    let started = live.seen.iter().find_map(|e| match e {
        ChatEvent::AgentStarted { call, parent, .. } => Some((call.clone(), parent.clone())),
        _ => None,
    });
    let finished = live
        .seen
        .iter()
        .any(|e| matches!(e, ChatEvent::AgentFinished { .. }));
    assert!(ok && finished, "{:?}", kinds(&live.seen));
    let (call, parent) = started.expect("no subagent");
    assert!(
        !call.is_empty() && parent.is_none(),
        "{:?}",
        kinds(&live.seen)
    );
    eprintln!(
        "claude: subagent started and finished: {:?}",
        kinds(&live.seen)
    );
    live.end().await;
    let _ = std::fs::remove_dir_all(&folder);
}

/// AC.14: the agent starts in the output style asked for, and changes to another one between turns.
#[tokio::test]
#[ignore = "spends turns of the logged-in claude"]
async fn claude_output_style() {
    let folder = scratch();
    let start = StartSettings {
        style: "Concise".into(),
        ..cheap(Program::Claude)
    };
    let mut live = Live::start(Program::Claude, start, &folder).await;
    let ask = "Reply with exactly one word: pong. Do not run any tools.";
    let named = |seen: &[ChatEvent], wanted: &str| {
        seen.iter()
            .any(|e| matches!(e, ChatEvent::OutputStyle { style } if style == wanted))
    };
    let before = live.seen.clone();
    assert!(live.turn(ask).await, "{:?}", kinds(&live.seen));
    let first = [before, live.seen.clone()].concat();
    assert!(
        live.said("pong") && named(&first, "Concise"),
        "{:?}",
        kinds(&first)
    );

    let change = live.reader.lock().unwrap().output_style("Explanatory");
    live.apply(change).await;
    assert!(live.turn(ask).await, "{:?}", kinds(&live.seen));
    let changed = named(&live.seen, "Explanatory");
    assert!(live.said("pong") && changed, "{:?}", kinds(&live.seen));
    eprintln!("claude: started in one output style and changed to another, answering in both");
    live.end().await;
    let _ = std::fs::remove_dir_all(&folder);
}

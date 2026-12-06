//! What the screen receives each poll. Field names are camelCase for the TypeScript side.

use crate::codex::{CodexLimits, CodexWindow};
use crate::ended::{EndedView, Program};
use crate::messages::MessageView;
use crate::statusline::LimitWindow;
use crate::transcript::{Activity, Event, Tokens};
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MachineKind {
    Local,
    Wsl,
    Ssh,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineView {
    pub id: String,
    pub label: String,
    pub kind: MachineKind,
    /// Why this machine could not be read this time, in the display language.
    pub error: Option<String>,
    pub unreadable: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Working,
    Waiting,
    Idle,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextView {
    pub used: u64,
    pub window: u64,
    /// The window size came from the status line; otherwise it is a guess from what was seen.
    pub window_known: bool,
    pub percent: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Warning {
    LongWait { seconds: i64 },
    ContextHigh { percent: f64 },
    Stalled { seconds: i64 },
    RepeatedFailure { target: String },
    RepeatedEdit { path: String, count: usize },
    RateLimited { until: i64 },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentView {
    pub id: String,
    pub agent_type: Option<String>,
    pub description: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub started_at: Option<i64>,
    pub finished: bool,
    pub depth: u32,
    pub activity: Activity,
    pub tools: u32,
    pub errors: u32,
    pub context_used: u64,
    pub last_activity: Option<i64>,
}

/// What a session's process and the processes it started use on their machine.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessUse {
    /// Percent of the machine's CPU, all of its processors together; none on the first reading.
    pub cpu: Option<f64>,
    /// Memory the processes hold, in bytes.
    pub memory: u64,
    pub processes: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    /// `<machine>/<sessionId>`: stable across polls.
    pub key: String,
    pub machine: String,
    /// The agent the session is: Claude Code or Codex.
    pub program: Program,
    pub session_id: String,
    /// The session's process; 0 where the session's files do not tell it (Codex).
    pub pid: u32,
    pub name: String,
    pub title: Option<String>,
    pub cwd: Option<String>,
    pub entrypoint: Option<String>,
    pub version: Option<String>,
    pub state: State,
    pub waiting_for: Option<String>,
    pub state_since: Option<i64>,
    pub started_at: Option<i64>,
    pub activity: Activity,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub context: ContextView,
    pub tokens: Tokens,
    /// Reading began partway through a long transcript: totals cover only what was read.
    pub partial: bool,
    pub cost_usd: Option<f64>,
    pub tools: u32,
    pub errors: u32,
    pub compactions: u32,
    pub last_prompt: Option<String>,
    pub git_branch: Option<String>,
    pub last_activity: Option<i64>,
    pub subagents: Vec<SubagentView>,
    pub events: Vec<Event>,
    pub warnings: Vec<Warning>,
    /// Messages the session or its subagents sent or received lately, oldest first.
    pub messages: Vec<MessageView>,
    /// What its processes use; filled in by the caller where it can read the processes.
    pub resources: Option<ProcessUse>,
    #[serde(skip)]
    pub edited: Vec<(String, i64)>,
    #[serde(skip)]
    pub limits: Option<(Option<LimitWindow>, Option<LimitWindow>)>,
    #[serde(skip)]
    pub rate_limited_until: Option<i64>,
    /// A Codex session's usage limits from its last `token_count` record.
    #[serde(skip)]
    pub codex_limits: Option<CodexLimits>,
}

/// The account's Codex usage, from the newest rollout record that held it. Codex keeps it apart
/// from Claude Code's: other windows, another account.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexUsageView {
    pub primary: Option<CodexWindow>,
    /// Null where the plan has one window only.
    pub secondary: Option<CodexWindow>,
    /// When the record was written.
    pub as_of: Option<i64>,
    /// The running session whose rollout gave the numbers.
    pub source: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageView {
    pub five_hour: Option<LimitWindow>,
    pub seven_day: Option<LimitWindow>,
    /// A transcript recorded a refused request; requests resume at this time.
    pub rate_limited_until: Option<i64>,
    /// The session whose status line gave the numbers, when it still runs.
    pub source: Option<String>,
    /// When the status line that gave the numbers was written; null when that is not known.
    pub as_of: Option<i64>,
}

/// The newest usage numbers a machine's status line copies held, of a running session or not.
#[derive(Debug, Clone, PartialEq)]
pub struct LastUsage {
    pub session: String,
    /// When the copy was written, milliseconds since the epoch.
    pub at: i64,
    pub five_hour: Option<LimitWindow>,
    pub seven_day: Option<LimitWindow>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Conflict {
    SameFile { path: String, sessions: Vec<String> },
    SameFolder { cwd: String, sessions: Vec<String> },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub at: i64,
    pub machines: Vec<MachineView>,
    pub sessions: Vec<SessionView>,
    pub usage: UsageView,
    pub conflicts: Vec<Conflict>,
    /// Every machine's sessions that have ended lately, newest first; filled in by the caller.
    pub ended: Vec<EndedView>,
    pub codex_usage: CodexUsageView,
}

/// Two sessions writing the same file within this time are reported.
const CONFLICT_MS: i64 = 15 * 60 * 1000;

impl Snapshot {
    /// `last` is each machine's [`LastUsage`]: the numbers when no running session has them.
    pub fn build(
        at: i64,
        machines: Vec<MachineView>,
        mut sessions: Vec<SessionView>,
        last: &[LastUsage],
    ) -> Self {
        sessions.sort_by(|a, b| {
            a.started_at
                .cmp(&b.started_at)
                .then_with(|| a.key.cmp(&b.key))
        });
        let usage = usage(&sessions, last, at);
        let conflicts = conflicts(&sessions, at);
        Snapshot {
            at,
            machines,
            sessions,
            usage,
            conflicts,
            ended: Vec::new(),
            codex_usage: CodexUsageView::default(),
        }
    }

    /// Sets the Codex usage from each machine's newest limits ([`crate::CodexMonitor`]). A window
    /// whose reset has passed is left out.
    pub fn with_codex(mut self, last: &[CodexLimits]) -> Self {
        let at = self.at;
        let window = |w: Option<CodexWindow>| w.filter(|w| w.resets_at.is_none_or(|r| r > at));
        if let Some(newest) = last
            .iter()
            .filter(|l| window(l.primary).is_some() || window(l.secondary).is_some())
            .max_by_key(|l| l.at)
        {
            self.codex_usage = CodexUsageView {
                primary: window(newest.primary),
                secondary: window(newest.secondary),
                as_of: Some(newest.at),
                source: self
                    .sessions
                    .iter()
                    .find(|s| s.codex_limits.is_some_and(|l| l.at == newest.at))
                    .map(|s| s.key.clone()),
            };
        }
        self
    }
}

/// A window whose reset has passed no longer says how much is used.
fn current(window: Option<LimitWindow>, at: i64) -> Option<LimitWindow> {
    window.filter(|w| w.resets_at.is_none_or(|reset| reset > at))
}

/// Limits are per account: the newest status line copy speaks for all sessions, whether its
/// session still runs or not. Running sessions' own copies are the fallback when no copy's time
/// is known.
fn usage(sessions: &[SessionView], last: &[LastUsage], at: i64) -> UsageView {
    let mut view = UsageView::default();
    let newest = last
        .iter()
        .map(|l| (l, current(l.five_hour, at), current(l.seven_day, at)))
        .filter(|(_, five, seven)| five.is_some() || seven.is_some())
        .max_by_key(|(l, ..)| l.at);
    if let Some((last, five, seven)) = newest {
        view.five_hour = five;
        view.seven_day = seven;
        view.as_of = Some(last.at);
        view.source = sessions
            .iter()
            .find(|s| s.session_id == last.session)
            .map(|s| s.key.clone());
    } else if let Some((session, five, seven)) = sessions
        .iter()
        .filter_map(|s| {
            let (five, seven) = s.limits?;
            let (five, seven) = (current(five, at), current(seven, at));
            (five.is_some() || seven.is_some()).then_some((s, five, seven))
        })
        .max_by_key(|(s, ..)| s.last_activity.unwrap_or(0))
    {
        view.five_hour = five;
        view.seven_day = seven;
        view.source = Some(session.key.clone());
    }
    view.rate_limited_until = sessions
        .iter()
        .filter_map(|s| s.rate_limited_until)
        .filter(|&until| until > at)
        .max();
    view
}

fn conflicts(sessions: &[SessionView], at: i64) -> Vec<Conflict> {
    let mut files: BTreeMap<(String, String), Vec<String>> = BTreeMap::new();
    let mut folders: BTreeMap<(String, String), Vec<String>> = BTreeMap::new();
    for session in sessions {
        let mut seen = Vec::new();
        for (path, when) in &session.edited {
            // One file written under two spellings is still one session's.
            let path = normalize(path);
            if at - when <= CONFLICT_MS && !seen.contains(&path) {
                seen.push(path.clone());
                files
                    .entry((session.machine.clone(), path))
                    .or_default()
                    .push(session.key.clone());
            }
        }
        if session.state == State::Working
            && let Some(cwd) = &session.cwd
        {
            folders
                .entry((session.machine.clone(), normalize(cwd)))
                .or_default()
                .push(session.key.clone());
        }
    }
    let files = files
        .into_iter()
        .filter(|(_, keys)| keys.len() > 1)
        .map(|((_, path), sessions)| Conflict::SameFile { path, sessions });
    let folders = folders
        .into_iter()
        .filter(|(_, keys)| keys.len() > 1)
        .map(|((_, cwd), sessions)| Conflict::SameFolder { cwd, sessions });
    files.chain(folders).collect()
}

/// Windows paths differ in case and separators between tools.
fn normalize(path: &str) -> String {
    let path = path.trim_end_matches(['/', '\\']);
    if path.as_bytes().get(1) == Some(&b':') {
        path.replace('\\', "/").to_lowercase()
    } else {
        path.to_owned()
    }
}

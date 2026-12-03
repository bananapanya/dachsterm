//! What the screen receives each poll. Field names are camelCase for the TypeScript side.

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
    pub finished: bool,
    pub depth: u32,
    pub activity: Activity,
    pub tools: u32,
    pub errors: u32,
    pub context_used: u64,
    pub last_activity: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    /// `<machine>/<sessionId>`: stable across polls.
    pub key: String,
    pub machine: String,
    pub session_id: String,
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
    pub series: Vec<u64>,
    pub warnings: Vec<Warning>,
    #[serde(skip)]
    pub edited: Vec<(String, i64)>,
    #[serde(skip)]
    pub limits: Option<(Option<LimitWindow>, Option<LimitWindow>)>,
    #[serde(skip)]
    pub rate_limited_until: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageView {
    pub five_hour: Option<LimitWindow>,
    pub seven_day: Option<LimitWindow>,
    /// A transcript recorded a refused request; requests resume at this time.
    pub rate_limited_until: Option<i64>,
    /// The session whose status line gave the numbers.
    pub source: Option<String>,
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
}

/// Two sessions writing the same file within this time are reported.
const CONFLICT_MS: i64 = 15 * 60 * 1000;

impl Snapshot {
    pub fn build(at: i64, machines: Vec<MachineView>, mut sessions: Vec<SessionView>) -> Self {
        sessions.sort_by(|a, b| {
            a.started_at
                .cmp(&b.started_at)
                .then_with(|| a.key.cmp(&b.key))
        });
        let usage = usage(&sessions, at);
        let conflicts = conflicts(&sessions, at);
        Snapshot {
            at,
            machines,
            sessions,
            usage,
            conflicts,
        }
    }
}

/// Limits are per account: the newest status line speaks for all sessions.
fn usage(sessions: &[SessionView], at: i64) -> UsageView {
    let mut view = UsageView::default();
    let newest = sessions
        .iter()
        .filter(|s| {
            s.limits
                .as_ref()
                .is_some_and(|(five, seven)| five.is_some() || seven.is_some())
        })
        .max_by_key(|s| s.last_activity.unwrap_or(0));
    if let Some(session) = newest
        && let Some((five, seven)) = session.limits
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
            if at - when <= CONFLICT_MS && !seen.contains(path) {
                seen.push(path.clone());
                files
                    .entry((session.machine.clone(), normalize(path)))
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

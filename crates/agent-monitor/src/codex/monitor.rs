//! One machine's running Codex sessions between polls. A session runs while its process holds the
//! session's writer lock; the reader that lists the machine decides that and hands over the
//! rollouts. The end of each rollout is read as Claude Code transcripts are; its start, where the
//! session's folder and version are, is read once more when reading began partway through.

use super::{CodexLimits, CodexStats, Meta, parse_head};
use crate::discovery::{Chunk, FoundCodex, ReadRequest};
use crate::ended::{HEAD_MAX, Program};
use crate::monitor::{Limits, warnings};
use crate::track::Track;
use crate::transcript::Activity;
use crate::view::{ContextView, SessionView, State};
use std::collections::HashMap;

/// Keeps one poll's script short: the rest waits for the next poll.
const MAX_REQUESTS: usize = 16;
/// The window a session is assumed to have before a record names it.
const WINDOW_GUESS: u64 = 272_000;

enum Head {
    /// Reading began at the start: the stream itself holds `session_meta`.
    InStream,
    Unread,
    /// None: the first line is not a rollout's.
    Read(Option<Meta>),
}

struct Session {
    name: Option<String>,
    track: Track<CodexStats>,
    head: Head,
}

impl Session {
    fn new(found: &FoundCodex, window: u64) -> Self {
        let track = Track::new(
            &found.rollout.path,
            found.rollout.size,
            window,
            CodexStats::default(),
        );
        let head = if track.partial {
            Head::Unread
        } else {
            Head::InStream
        };
        Session {
            name: found.name.clone(),
            track,
            head,
        }
    }

    fn meta(&self) -> Option<&Meta> {
        match &self.head {
            Head::Read(meta) => meta.as_ref(),
            _ => Some(&self.track.stats.meta),
        }
    }

    /// Not a rollout this reader knows: counted, never shown as an empty session.
    fn unreadable(&self) -> bool {
        matches!(self.head, Head::Read(None)) || self.track.stats.foreign
    }
}

#[derive(Default)]
pub struct CodexMonitor {
    sessions: HashMap<String, Session>,
    /// The newest usage limits a rollout of this machine held, kept after its session ends.
    last: Option<CodexLimits>,
}

impl CodexMonitor {
    /// Takes in the running sessions; [`CodexMonitor::requests`] then says what to read.
    pub fn plan(&mut self, found: Vec<FoundCodex>, limits: Limits) {
        self.sessions
            .retain(|id, _| found.iter().any(|f| &f.id == id));
        for session in &found {
            let entry = self
                .sessions
                .entry(session.id.clone())
                .or_insert_with(|| Session::new(session, limits.initial_window));
            if entry.track.path != session.rollout.path {
                *entry = Session::new(session, limits.initial_window);
            }
            entry.name = session.name.clone().or(entry.name.take());
            entry
                .track
                .resize(session.rollout.size, limits.initial_window);
        }
    }

    /// The ranges still unread: each session's start when it is needed, then its new records.
    pub fn requests(&self, limits: Limits, mut budget: u64) -> Vec<ReadRequest> {
        let mut requests = Vec::new();
        for session in self.sessions.values() {
            if requests.len() >= MAX_REQUESTS {
                break;
            }
            if matches!(session.head, Head::Unread) && budget >= HEAD_MAX {
                budget -= HEAD_MAX;
                requests.push(ReadRequest {
                    path: session.track.path.clone(),
                    offset: 0,
                    max: HEAD_MAX,
                });
            }
            if let Some(request) = session.track.request(limits.read_max.min(budget))
                && request.max > 0
            {
                budget -= request.max;
                requests.push(request);
            }
        }
        requests
    }

    pub fn apply(&mut self, chunks: &[Chunk], limits: Limits) {
        for session in self.sessions.values_mut() {
            let path = session.track.path.clone();
            for chunk in chunks.iter().filter(|c| c.path == path) {
                if chunk.offset == 0
                    && session.track.offset > 0
                    && matches!(session.head, Head::Unread)
                {
                    session.head = Head::Read(parse_head(&chunk.bytes).map(|(meta, _)| meta));
                } else {
                    session.track.apply(chunk, limits.initial_window);
                }
            }
            if let Some(limits) = session.track.stats.limits
                && self.last.is_none_or(|last| last.at < limits.at)
            {
                self.last = Some(limits);
            }
        }
    }

    pub fn last_limits(&self) -> Option<CodexLimits> {
        self.last
    }

    pub fn unreadable(&self) -> u32 {
        self.sessions.values().filter(|s| s.unreadable()).count() as u32
    }

    pub fn views(&self, machine: &str, now: i64) -> Vec<SessionView> {
        self.sessions
            .iter()
            .filter(|(_, session)| !session.unreadable())
            .map(|(id, session)| view(machine, id, session, now))
            .collect()
    }
}

fn view(machine: &str, id: &str, session: &Session, now: i64) -> SessionView {
    let stats = &session.track.stats;
    let base = &stats.base;
    let empty = Meta::default();
    let meta = session.meta().unwrap_or(&empty);
    let cwd = stats.cwd.clone().or_else(|| meta.cwd.clone());
    let state = if stats.turn_open {
        State::Working
    } else {
        State::Idle
    };
    let window = stats.context_window.unwrap_or(WINDOW_GUESS);
    let mut view = SessionView {
        key: format!("{machine}/{id}"),
        machine: machine.to_owned(),
        program: Program::Codex,
        session_id: id.to_owned(),
        pid: 0,
        name: name(session.name.as_deref(), cwd.as_deref(), id),
        title: session.name.clone(),
        cwd,
        entrypoint: meta.originator.clone(),
        version: meta.version.clone(),
        state,
        waiting_for: None,
        state_since: stats.turn_changed.or(base.first_activity),
        started_at: meta.started_at.or(base.first_activity),
        activity: match state {
            State::Working => base.activity.clone().unwrap_or(Activity::Thinking),
            _ => Activity::None,
        },
        model: base.model.clone(),
        effort: base.effort.clone(),
        context: ContextView {
            used: base.context_used,
            window,
            window_known: stats.context_window.is_some(),
            percent: (base.context_used as f64 / window as f64 * 100.0).min(100.0),
        },
        tokens: base.tokens,
        partial: session.track.partial,
        cost_usd: None,
        tools: base.tools,
        errors: base.errors,
        compactions: base.compactions,
        last_prompt: base.last_prompt.clone(),
        git_branch: base.git_branch.clone().or_else(|| meta.git_branch.clone()),
        last_activity: base.last_activity,
        subagents: Vec::new(),
        events: base.events.iter().rev().take(30).rev().cloned().collect(),
        // No context history for Codex: the screen no longer draws one.
        context_history: Vec::new(),
        warnings: Vec::new(),
        edited: Vec::new(),
        limits: None,
        codex_limits: stats.limits,
        rate_limited_until: None,
    };
    view.warnings = warnings(&view, base, now);
    view
}

/// The thread's name, else its folder, else the start of its ID.
fn name(thread: Option<&str>, cwd: Option<&str>, id: &str) -> String {
    if let Some(name) = thread {
        return name.to_owned();
    }
    let folder = cwd
        .unwrap_or("")
        .trim_end_matches(['/', '\\'])
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("");
    if folder.is_empty() {
        id.chars().take(8).collect()
    } else {
        folder.to_owned()
    }
}

//! One machine's sessions between polls: where each transcript was read up to, and what it said.

use crate::codex::CodexMonitor;
use crate::discovery::{Chunk, Discovery, ReadRequest, RecentStatusline};
use crate::messages::{self, Entry, Note, Owned};
use crate::session_file::{SessionFile, Status, clip};
use crate::statusline::{self, Statusline};
use crate::track::{Lines, Track};
use crate::transcript::{Activity, Event, EventKind, TranscriptStats};
use crate::view::{ContextView, LastUsage, SessionView, State, SubagentView, Warning};
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap};

#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// A transcript first seen is read from this many bytes before its end.
    pub initial_window: u64,
    /// The most read from one file in one poll; the rest comes next time.
    pub read_max: u64,
    /// The most read from all files of the machine in one poll.
    pub poll_max: u64,
}

impl Limits {
    pub const LOCAL: Limits = Limits {
        initial_window: 16 << 20,
        read_max: 16 << 20,
        poll_max: 96 << 20,
    };
    pub const REMOTE: Limits = Limits {
        initial_window: 2 << 20,
        read_max: 2 << 20,
        poll_max: 6 << 20,
    };
}

/// Keeps one poll's script short: the rest waits for the next poll.
const MAX_REQUESTS: usize = 48;

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct SubagentMeta {
    agent_type: Option<String>,
    description: Option<String>,
    model: Option<String>,
    #[serde(default)]
    finished: bool,
    spawn_depth: Option<u32>,
}

struct Subagent {
    meta: SubagentMeta,
    track: Option<Track<TranscriptStats>>,
}

impl Lines for TranscriptStats {
    fn record(&mut self, line: &[u8]) {
        TranscriptStats::record(self, line);
    }
    fn fresh(&self) -> Self {
        let mut stats = TranscriptStats::default();
        stats.subagent = self.subagent;
        stats
    }
}

/// A transcript read from `window` bytes before its end.
fn transcript(path: &str, size: u64, window: u64, subagent: bool) -> Track<TranscriptStats> {
    let mut stats = TranscriptStats::default();
    stats.subagent = subagent;
    Track::new(path, size, window, stats)
}

struct Tracked {
    file: SessionFile,
    transcript: Option<Track<TranscriptStats>>,
    subagents: BTreeMap<String, Subagent>,
    statusline: Option<Statusline>,
    /// Events the session file and subagent files tell, merged with the transcript's.
    events: Vec<Event>,
    status_changed: Option<i64>,
}

#[derive(Default)]
pub struct MachineMonitor {
    sessions: HashMap<String, Tracked>,
    seen_once: bool,
    last_usage: Option<LastUsage>,
    codex: CodexMonitor,
}

impl MachineMonitor {
    /// Takes in what the machine has now and returns the byte ranges to read next.
    pub fn plan(&mut self, mut discovery: Discovery, limits: Limits, now: i64) -> Vec<ReadRequest> {
        let codex = std::mem::take(&mut discovery.codex);
        self.codex.plan(codex, limits);
        let announce = self.seen_once;
        self.seen_once = true;
        self.keep_last_usage(&discovery.recent);
        let mut live = Vec::new();
        for found in discovery.sessions {
            let id = found.file.session_id.clone();
            live.push(id.clone());
            let tracked = self.sessions.entry(id).or_insert_with(|| Tracked {
                file: found.file.clone(),
                transcript: None,
                subagents: BTreeMap::new(),
                statusline: None,
                events: Vec::new(),
                status_changed: Some(now),
            });
            if tracked.file.status != found.file.status {
                tracked.status_changed = Some(now);
                if found.file.status == Some(Status::Waiting) {
                    let text = found.file.waiting_for.clone();
                    tracked.events.push(Event {
                        at: now,
                        kind: EventKind::Waiting,
                        name: None,
                        text,
                    });
                }
            }
            tracked.file = found.file;
            if let Some(stat) = found.transcript {
                let track = tracked.transcript.get_or_insert_with(|| {
                    transcript(&stat.path, stat.size, limits.initial_window, false)
                });
                track.resize(stat.size, limits.initial_window);
            }
            tracked.statusline = found
                .statusline
                .and_then(|bytes| statusline::parse(&bytes).ok());
            for agent in found.subagents {
                let meta: SubagentMeta = agent
                    .meta
                    .and_then(|bytes| serde_json::from_slice(&bytes).ok())
                    .unwrap_or_default();
                let fresh = !tracked.subagents.contains_key(&agent.id);
                let entry = tracked
                    .subagents
                    .entry(agent.id.clone())
                    .or_insert_with(|| Subagent {
                        meta: SubagentMeta::default(),
                        track: None,
                    });
                let name = meta.agent_type.clone();
                if announce && fresh && !meta.finished {
                    tracked.events.push(Event {
                        at: now,
                        kind: EventKind::SubagentStart,
                        name: name.clone(),
                        text: meta.description.clone(),
                    });
                }
                if announce && !fresh && meta.finished && !entry.meta.finished {
                    tracked.events.push(Event {
                        at: now,
                        kind: EventKind::SubagentEnd,
                        name,
                        text: meta.description.clone(),
                    });
                }
                entry.meta = meta;
                if let Some(stat) = agent.transcript {
                    let track = entry.track.get_or_insert_with(|| {
                        transcript(&stat.path, stat.size, limits.initial_window / 4, true)
                    });
                    track.size = track.size.max(stat.size);
                }
            }
            let excess = tracked.events.len().saturating_sub(20);
            tracked.events.drain(..excess);
        }
        self.sessions.retain(|id, _| live.contains(id));
        self.requests(limits)
    }

    /// The newest usage numbers this machine's status line copies have held.
    pub fn last_usage(&self) -> Option<&LastUsage> {
        self.last_usage.as_ref()
    }

    /// The newest Codex usage limits this machine's rollouts have held.
    pub fn codex_limits(&self) -> Option<crate::CodexLimits> {
        self.codex.last_limits()
    }

    /// Codex rollouts of running sessions that are not ones this reader knows.
    pub fn codex_unreadable(&self) -> u32 {
        self.codex.unreadable()
    }

    /// `recent` is newest first. A copy without numbers (a session's first draw) is passed over,
    /// and what an earlier poll found stays until a newer copy has numbers.
    fn keep_last_usage(&mut self, recent: &[RecentStatusline]) {
        for copy in recent {
            if self
                .last_usage
                .as_ref()
                .is_some_and(|l| l.at >= copy.modified)
            {
                return;
            }
            let Ok(line) = statusline::parse(&copy.bytes) else {
                continue;
            };
            if line.five_hour.is_some() || line.seven_day.is_some() {
                self.last_usage = Some(LastUsage {
                    session: copy.session.clone(),
                    at: copy.modified,
                    five_hour: line.five_hour,
                    seven_day: line.seven_day,
                });
                return;
            }
        }
    }

    /// The ranges still unread, transcripts before subagents, then Codex rollouts, within the
    /// poll's budget.
    pub fn requests(&self, limits: Limits) -> Vec<ReadRequest> {
        let mut requests = self.claude_requests(limits);
        let used: u64 = requests.iter().map(|r| r.max).sum();
        requests.extend(
            self.codex
                .requests(limits, limits.poll_max.saturating_sub(used)),
        );
        requests
    }

    fn claude_requests(&self, limits: Limits) -> Vec<ReadRequest> {
        let mains = self
            .sessions
            .values()
            .filter_map(|t| t.transcript.as_ref())
            .map(|t| (t, limits.read_max));
        // Finished subagents are read once to the end, then left alone.
        let agents = self
            .sessions
            .values()
            .flat_map(|t| t.subagents.values())
            .filter_map(|a| a.track.as_ref())
            .map(|t| (t, limits.read_max / 2));
        let mut budget = limits.poll_max;
        let mut requests = Vec::new();
        for (track, max) in mains.chain(agents) {
            if requests.len() == MAX_REQUESTS {
                break;
            }
            if let Some(request) = track.request(max.min(budget))
                && request.max > 0
            {
                budget -= request.max;
                requests.push(request);
            }
        }
        requests
    }

    pub fn apply(&mut self, chunks: &[Chunk], limits: Limits) {
        let mut by_path: HashMap<&str, &Chunk> = HashMap::new();
        for chunk in chunks {
            by_path.insert(chunk.path.as_str(), chunk);
        }
        for tracked in self.sessions.values_mut() {
            if let Some(track) = &mut tracked.transcript
                && let Some(chunk) = by_path.get(track.path.as_str())
            {
                track.apply(chunk, limits.initial_window);
            }
            for agent in tracked.subagents.values_mut() {
                if let Some(track) = &mut agent.track
                    && let Some(chunk) = by_path.get(track.path.as_str())
                {
                    track.apply(chunk, limits.initial_window / 4);
                }
            }
        }
        self.codex.apply(chunks, limits);
    }

    pub fn views(&self, machine: &str, now: i64) -> Vec<SessionView> {
        let mut views: Vec<SessionView> = self
            .sessions
            .values()
            .map(|tracked| view(machine, tracked, now))
            .collect();
        let (entries, notes) = self.message_notes(machine);
        messages::attach(&mut views, &entries, &notes);
        views.extend(self.codex.views(machine, now));
        views
    }

    /// Who runs on the machine, and every message its transcripts recorded, for [`messages`].
    /// Codex records no messages between agents.
    fn message_notes(&self, machine: &str) -> (Vec<Entry>, Vec<Owned>) {
        let empty = TranscriptStats::default();
        let mut entries = Vec::new();
        let mut notes = Vec::new();
        for tracked in self.sessions.values() {
            let key = format!("{machine}/{}", tracked.file.session_id);
            let stats = tracked.transcript.as_ref().map_or(&empty, |t| &t.stats);
            let owned = |agent: Option<&String>, note: &Note| Owned {
                session: key.clone(),
                agent: agent.cloned(),
                note: note.clone(),
            };
            notes.extend(stats.messages.iter().map(|n| owned(None, n)));
            for (id, agent) in &tracked.subagents {
                if let Some(track) = &agent.track {
                    notes.extend(track.stats.messages.iter().map(|n| owned(Some(id), n)));
                }
            }
            entries.push(Entry {
                key: key.clone(),
                session_id: tracked.file.session_id.clone(),
                name: name(&tracked.file, stats),
                file_name: tracked.file.name.clone(),
                socket: tracked.file.messaging_socket.clone(),
                agents: tracked
                    .subagents
                    .iter()
                    .map(|(id, agent)| (id.clone(), agent_name(&agent.meta, id)))
                    .collect(),
            });
        }
        (entries, notes)
    }
}

const WINDOW_SMALL: u64 = 200_000;
const WINDOW_LARGE: u64 = 1_000_000;

fn view(machine: &str, tracked: &Tracked, now: i64) -> SessionView {
    let empty = TranscriptStats::default();
    let (stats, partial) = tracked
        .transcript
        .as_ref()
        .map_or((&empty, false), |t| (&t.stats, t.partial));
    let file = &tracked.file;
    let state = match file.status {
        Some(Status::Busy) => State::Working,
        Some(Status::Waiting) => State::Waiting,
        Some(Status::Idle) => State::Idle,
        // Older versions write no status: a turn that has not ended and was active lately is work.
        None if !stats.turn_ended && stats.last_activity.is_some_and(|at| now - at < 60_000) => {
            State::Working
        }
        None => State::Idle,
    };
    let line = tracked.statusline.as_ref();
    let window_known = line.and_then(|l| l.context_window).is_some();
    let window =
        line.and_then(|l| l.context_window)
            .unwrap_or(if stats.max_context_seen > WINDOW_SMALL {
                WINDOW_LARGE
            } else {
                WINDOW_SMALL
            });
    let percent = (stats.context_used as f64 / window as f64 * 100.0).min(100.0);
    let state_since = file.status_since.or(tracked.status_changed);
    let mut events: Vec<Event> = stats
        .events
        .iter()
        .cloned()
        .chain(tracked.events.iter().cloned())
        .collect();
    events.sort_by_key(|e| e.at);
    let excess = events.len().saturating_sub(30);
    events.drain(..excess);
    let subagents = tracked
        .subagents
        .iter()
        .map(|(id, agent)| {
            let stats = agent.track.as_ref().map(|t| &t.stats);
            SubagentView {
                id: id.clone(),
                agent_type: agent.meta.agent_type.clone(),
                description: agent.meta.description.clone(),
                // The transcript names the model that answered; the record, the one asked for.
                model: stats
                    .and_then(|s| s.model.clone())
                    .or_else(|| agent.meta.model.clone()),
                effort: stats.and_then(|s| s.effort.clone()),
                started_at: stats.and_then(|s| s.first_activity),
                finished: agent.meta.finished,
                depth: agent.meta.spawn_depth.unwrap_or(1),
                activity: if agent.meta.finished {
                    Activity::None
                } else {
                    stats
                        .and_then(|s| s.activity.clone())
                        .unwrap_or(Activity::Thinking)
                },
                tools: stats.map_or(0, |s| s.tools),
                errors: stats.map_or(0, |s| s.errors),
                context_used: stats.map_or(0, |s| s.context_used),
                last_activity: stats.and_then(|s| s.last_activity),
            }
        })
        .collect();
    let activity = match state {
        State::Idle => Activity::None,
        _ => stats.activity.clone().unwrap_or(Activity::Thinking),
    };
    let mut view = SessionView {
        key: format!("{machine}/{}", file.session_id),
        machine: machine.to_owned(),
        program: crate::ended::Program::Claude,
        session_id: file.session_id.clone(),
        pid: file.pid,
        name: name(file, stats),
        title: stats.title.clone(),
        cwd: file.cwd.clone(),
        entrypoint: file.entrypoint.clone(),
        version: file.version.clone(),
        state,
        waiting_for: file.waiting_for.clone().filter(|_| state == State::Waiting),
        state_since,
        started_at: file.started_at,
        activity,
        model: stats.model.clone(),
        effort: stats.effort.clone(),
        context: ContextView {
            used: stats.context_used,
            window,
            window_known,
            percent,
        },
        tokens: stats.tokens,
        partial,
        cost_usd: line.and_then(|l| l.cost_usd).or(stats.cost_usd),
        tools: stats.tools,
        errors: stats.errors,
        compactions: stats.compactions,
        last_prompt: stats.last_prompt.clone(),
        git_branch: stats.git_branch.clone(),
        last_activity: stats.last_activity,
        subagents,
        events,
        warnings: Vec::new(),
        messages: Vec::new(),
        resources: None,
        edited: stats.edited.iter().cloned().collect(),
        limits: line.map(|l| (l.five_hour, l.seven_day)),
        rate_limited_until: stats.rate_limited_until,
        codex_limits: None,
    };
    view.warnings = warnings(&view, stats, now);
    view
}

/// A subagent as a message's side: what it was asked to do, else its kind.
fn agent_name(meta: &SubagentMeta, id: &str) -> String {
    meta.description
        .as_deref()
        .or(meta.agent_type.as_deref())
        .filter(|text| !text.trim().is_empty())
        .map_or_else(|| id.to_owned(), |text| clip(text, 40))
}

/// The name the user gave the session, else the conversation's title (what the editor's tab
/// shows), else the name Claude Code made from the folder, else the folder itself.
fn name(file: &SessionFile, stats: &TranscriptStats) -> String {
    if let Some(name) = file.name.as_ref().filter(|_| !file.name_derived) {
        return name.clone();
    }
    if let Some(title) = &stats.title {
        return title.clone();
    }
    if let Some(name) = &file.name {
        return name.clone();
    }
    let cwd = file.cwd.as_deref().unwrap_or("");
    let folder = cwd
        .trim_end_matches(['/', '\\'])
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("");
    if !folder.is_empty() {
        folder.to_owned()
    } else {
        file.session_id.chars().take(8).collect()
    }
}

const LONG_WAIT_MS: i64 = 60_000;
const STALL_MS: i64 = 10 * 60_000;
const HIGH_CONTEXT: f64 = 80.0;
/// Ordinary work edits a file a few times; this many edits in this time looks like a loop.
const REPEATED_EDITS: usize = 8;
const REPEATED_EDIT_MS: i64 = 15 * 60_000;

pub(crate) fn warnings(view: &SessionView, stats: &TranscriptStats, now: i64) -> Vec<Warning> {
    let mut out = Vec::new();
    if view.state == State::Waiting
        && let Some(since) = view.state_since
        && now - since >= LONG_WAIT_MS
    {
        out.push(Warning::LongWait {
            seconds: (now - since) / 1000,
        });
    }
    if view.context.percent >= HIGH_CONTEXT {
        out.push(Warning::ContextHigh {
            percent: view.context.percent,
        });
    }
    if view.state == State::Working
        && let Some(last) = stats.last_activity
        && now - last >= STALL_MS
    {
        out.push(Warning::Stalled {
            seconds: (now - last) / 1000,
        });
    }
    let recent: Vec<_> = stats.recent_tools.iter().rev().take(3).collect();
    if recent.len() == 3
        && recent
            .iter()
            .all(|t| t.error && t.name == recent[0].name && t.target == recent[0].target)
    {
        out.push(Warning::RepeatedFailure {
            target: recent[0]
                .target
                .clone()
                .unwrap_or_else(|| recent[0].name.clone()),
        });
    }
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for (path, at) in &stats.edited {
        if now - at <= REPEATED_EDIT_MS {
            *counts.entry(path).or_default() += 1;
        }
    }
    if let Some((path, count)) = counts
        .into_iter()
        .filter(|(_, n)| *n >= REPEATED_EDITS)
        .max_by_key(|(_, n)| *n)
    {
        out.push(Warning::RepeatedEdit {
            path: path.to_owned(),
            count,
        });
    }
    if let Some(until) = stats.rate_limited_until.filter(|&until| until > now) {
        out.push(Warning::RateLimited { until });
    }
    out
}

#[cfg(test)]
mod tests;

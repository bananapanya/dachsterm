//! Codex rollouts: `<codex home>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`, one JSON record a
//! line, `{timestamp, type, payload}`. A session's first line (`session_meta`) names its folder and
//! version; `turn_context` its model; `event_msg` records its turns (`task_started`,
//! `task_complete`) and token use with the account's usage limits (`token_count`); `response_item`
//! records its requests and tool calls. Records of other types, and fields this version does not
//! write, are passed over: the format changes between versions.
//!
//! Only what the monitor shows is kept: tool names and targets, a request's first line. Answers,
//! reasoning and tool output are never read past their record type.

mod monitor;

pub use monitor::CodexMonitor;

use crate::lines::parse_timestamp;
use crate::session_file::{clip, valid_session_id};
use crate::track::Lines;
use crate::transcript::{Activity, Event, EventKind, TranscriptStats, tool_target};
use serde::Serialize;
use serde_json::Value;

/// `rollout-<time>-<id>.jsonl` → `<id>`. Codex names a rollout by the time it began and the
/// session's UUID, and only a UUID is typed into a shell to continue one.
pub fn session_of(path: &str) -> Option<&str> {
    let name = path.rsplit(['/', '\\']).next()?;
    let stem = name.strip_prefix("rollout-")?.strip_suffix(".jsonl")?;
    let id = stem.get(stem.len().checked_sub(36)?..)?;
    crate::ended::is_uuid(id).then_some(id)
}

/// `<id>.lock` in `thread-writer-locks` → `<id>`; the coordination file and others are not sessions.
pub fn lock_session(name: &str) -> Option<&str> {
    let id = name.rsplit(['/', '\\']).next()?.strip_suffix(".lock")?;
    crate::ended::is_uuid(id).then_some(id)
}

/// One of the account's usage windows as a rollout records it.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexWindow {
    pub used_percentage: f64,
    /// The window's length: 300 for five hours, 10080 for a week.
    pub window_minutes: Option<u64>,
    /// Milliseconds since the epoch.
    pub resets_at: Option<i64>,
}

/// The usage limits one `token_count` record carried, and when it was written.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CodexLimits {
    pub at: i64,
    pub primary: Option<CodexWindow>,
    pub secondary: Option<CodexWindow>,
}

/// What `session_meta` says: written once, at the start of the file.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Meta {
    pub id: Option<String>,
    pub cwd: Option<String>,
    pub git_branch: Option<String>,
    pub commit: Option<String>,
    pub version: Option<String>,
    /// Which program wrote it: the CLI, the desktop app, an editor, another app.
    pub originator: Option<String>,
    pub started_at: Option<i64>,
}

impl Meta {
    fn read(payload: &Value, at: Option<i64>) -> Self {
        let text = |key: &str| {
            payload
                .get(key)
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
        };
        let git = |key: &str| {
            payload
                .pointer(&format!("/git/{key}"))
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
        };
        Meta {
            id: text("id").filter(|id| valid_session_id(id)),
            cwd: text("cwd"),
            git_branch: git("branch"),
            commit: git("commit_hash"),
            version: text("cli_version"),
            originator: text("originator").map(|o| clip(&o, 40)),
            started_at: text("timestamp").and_then(|t| parse_timestamp(&t)).or(at),
        }
    }
}

/// The records at the start of a rollout, for a session first seen partway through its file or for
/// an ended one. None when the first complete line is not a `session_meta` record: not a rollout
/// this reader knows. A first line not yet complete gives an empty `Meta`.
pub fn parse_head(bytes: &[u8]) -> Option<(Meta, Option<String>)> {
    let mut lines = bytes.split(|&b| b == b'\n').peekable();
    let mut meta = None;
    let mut prompt = None;
    while let Some(line) = lines.next() {
        if lines.peek().is_none() {
            break;
        }
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            // A line after the first that is not JSON is passed over.
            meta.as_ref()?;
            continue;
        };
        let kind = value.get("type").and_then(Value::as_str);
        let payload = value.get("payload");
        if meta.is_none() && (kind != Some("session_meta") || payload.is_none()) {
            return None;
        }
        let Some(payload) = payload else {
            continue;
        };
        if meta.is_none() {
            let at = value
                .get("timestamp")
                .and_then(Value::as_str)
                .and_then(parse_timestamp);
            meta = Some(Meta::read(payload, at));
            continue;
        }
        if prompt.is_none() {
            prompt = request_text(kind, payload);
        }
        if prompt.is_some() {
            break;
        }
    }
    Some((meta.unwrap_or_default(), prompt))
}

/// What the user asked, from either record a version writes for it. Context the CLI adds on its own
/// comes as tagged text (`<environment_context>`) or the instruction files (`# AGENTS.md`).
fn request_text(kind: Option<&str>, payload: &Value) -> Option<String> {
    let text = match (kind, payload.get("type").and_then(Value::as_str)) {
        (Some("event_msg"), Some("user_message")) => payload.get("message")?.as_str()?,
        (Some("response_item"), Some("message"))
            if payload.get("role").and_then(Value::as_str) == Some("user") =>
        {
            payload
                .get("content")?
                .as_array()?
                .iter()
                .filter_map(|block| block.get("text")?.as_str())
                .find(|text| !added_context(text))?
        }
        _ => return None,
    };
    let text = text.trim();
    (!text.is_empty() && !added_context(text)).then(|| clip(text, 200))
}

fn added_context(text: &str) -> bool {
    let text = text.trim_start();
    text.starts_with('<') || text.starts_with("# AGENTS.md")
}

/// A thread's name from `session_index.jsonl`, whose last line for an ID is its current name.
pub fn index_names(bytes: &[u8]) -> Vec<(String, String)> {
    let mut names: Vec<(String, String)> = Vec::new();
    for line in bytes.split(|&b| b == b'\n') {
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        let (Some(id), Some(name)) = (
            value.get("id").and_then(Value::as_str),
            value.get("thread_name").and_then(Value::as_str),
        ) else {
            continue;
        };
        if !valid_session_id(id) || name.trim().is_empty() {
            continue;
        }
        names.retain(|(known, _)| known != id);
        names.push((id.to_owned(), clip(name, 120)));
    }
    names
}

/// What one rollout says, built up line by line. The parts the monitor shares with Claude Code's
/// transcripts (tools, events, tokens, context) live in `base`.
#[derive(Debug, Default)]
pub struct CodexStats {
    pub base: TranscriptStats,
    pub meta: Meta,
    pub cwd: Option<String>,
    pub context_window: Option<u64>,
    pub limits: Option<CodexLimits>,
    /// A turn began and has not ended.
    pub turn_open: bool,
    /// When the last turn began or ended.
    pub turn_changed: Option<i64>,
    /// The records read were not this reader's: the file is not a rollout it knows.
    pub foreign: bool,
    lines: u32,
    known: u32,
}

impl Lines for CodexStats {
    fn record(&mut self, line: &[u8]) {
        CodexStats::record(self, line);
    }
    fn fresh(&self) -> Self {
        CodexStats::default()
    }
}

/// After this many lines with none of a rollout's records, the file is not one.
const FOREIGN_AFTER: u32 = 32;

impl CodexStats {
    pub fn record(&mut self, line: &[u8]) {
        self.lines = self.lines.saturating_add(1);
        let value = serde_json::from_slice::<Value>(line).ok();
        let Some((kind, payload)) = value.as_ref().and_then(|v| {
            let kind = v.get("type")?.as_str()?;
            Some((kind, v.get("payload")?))
        }) else {
            self.foreign = self.known == 0 && self.lines >= FOREIGN_AFTER;
            return;
        };
        let value = value.as_ref().expect("parsed above");
        self.known = self.known.saturating_add(1);
        self.foreign = false;
        let stamped = value
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(parse_timestamp);
        let base = &mut self.base;
        if let Some(at) = stamped {
            base.last_activity = Some(base.last_activity.map_or(at, |last| last.max(at)));
            base.first_activity = Some(base.first_activity.map_or(at, |first| first.min(at)));
        }
        let at = stamped.or(base.last_activity).unwrap_or(0);
        let inner = payload.get("type").and_then(Value::as_str);
        match (kind, inner) {
            ("session_meta", _) => {
                self.meta = Meta::read(payload, stamped);
                if self.cwd.is_none() {
                    self.cwd = self.meta.cwd.clone();
                }
                if let Some(branch) = &self.meta.git_branch {
                    base.git_branch = Some(branch.clone());
                }
            }
            ("turn_context", _) => self.settings(payload),
            // Newer versions record a change of model or folder this way too.
            ("event_msg", Some("thread_settings_applied")) => {
                if let Some(settings) = payload.get("thread_settings") {
                    self.settings(settings);
                }
            }
            ("event_msg", Some("task_started")) => {
                self.turn_open = true;
                self.turn_changed = Some(at);
                base.turn_ended = false;
                base.activity = Some(Activity::Thinking);
                if let Some(window) = window_of(payload) {
                    self.context_window = Some(window);
                }
            }
            ("event_msg", Some("task_complete" | "turn_aborted")) => {
                self.turn_open = false;
                self.turn_changed = Some(at);
                base.turn_ended = true;
                base.activity = None;
            }
            ("event_msg", Some("token_count")) => self.token_count(payload, at),
            ("event_msg", Some("context_compacted")) | ("compacted", _) => {
                base.compactions += 1;
                base.event(Event {
                    at,
                    kind: EventKind::Compact,
                    name: None,
                    text: None,
                });
            }
            ("event_msg", Some("user_message")) | ("response_item", Some("message")) => {
                if let Some(text) = request_text(Some(kind), payload) {
                    self.prompt(text, at);
                }
            }
            (
                "response_item",
                Some("function_call" | "custom_tool_call" | "local_shell_call" | "web_search_call"),
            ) => self.tool(payload, inner.unwrap_or(""), at),
            ("response_item", Some("function_call_output" | "custom_tool_call_output"))
                if self.turn_open =>
            {
                base.activity = Some(Activity::Thinking);
            }
            _ => {}
        }
    }

    fn settings(&mut self, payload: &Value) {
        let text = |pointer: &str| {
            payload
                .pointer(pointer)
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
        };
        if let Some(model) = text("/model").or_else(|| text("/collaboration_mode/settings/model")) {
            self.base.model = Some(clip(model, 40));
        }
        if let Some(effort) = text("/effort")
            .or_else(|| text("/reasoning_effort"))
            .or_else(|| text("/collaboration_mode/settings/reasoning_effort"))
        {
            self.base.effort = Some(clip(effort, 16));
        }
        if let Some(cwd) = text("/cwd") {
            self.cwd = Some(cwd.to_owned());
        }
    }

    fn token_count(&mut self, payload: &Value, at: i64) {
        let base = &mut self.base;
        if let Some(info) = payload.get("info").filter(|i| i.is_object()) {
            if let Some(window) = window_of(info) {
                self.context_window = Some(window);
            }
            if let Some(last) = info.get("last_token_usage") {
                let used = number(last, "total_tokens")
                    .unwrap_or_else(|| sum(last, &["input_tokens", "output_tokens"]));
                if used > 0 {
                    base.context_used = used;
                    base.max_context_seen = base.max_context_seen.max(used);
                }
            }
            if let Some(total) = info.get("total_token_usage") {
                // Input counts the cached part and the part written to the cache again.
                let cached = number(total, "cached_input_tokens").unwrap_or(0);
                let written = number(total, "cache_write_input_tokens").unwrap_or(0);
                base.tokens.input = number(total, "input_tokens")
                    .unwrap_or(0)
                    .saturating_sub(cached + written);
                base.tokens.cache_read = cached;
                base.tokens.cache_creation = written;
                base.tokens.output = number(total, "output_tokens").unwrap_or(0);
            }
        }
        if let Some(limits) = payload.get("rate_limits").filter(|l| l.is_object()) {
            let window = |key: &str| codex_window(limits.get(key)?, at);
            let (primary, secondary) = (window("primary"), window("secondary"));
            if primary.is_some() || secondary.is_some() {
                self.limits = Some(CodexLimits {
                    at,
                    primary,
                    secondary,
                });
            }
        }
    }

    fn prompt(&mut self, text: String, at: i64) {
        let base = &mut self.base;
        // Versions that write both records for one request repeat it.
        let repeated = base
            .events
            .back()
            .is_some_and(|e| e.kind == EventKind::Prompt && e.text.as_ref() == Some(&text));
        base.last_prompt = Some(text.clone());
        base.activity = Some(Activity::Thinking);
        if !repeated {
            base.event(Event {
                at,
                kind: EventKind::Prompt,
                name: None,
                text: Some(text),
            });
        }
    }

    fn tool(&mut self, payload: &Value, kind: &str, at: i64) {
        let name = match kind {
            "local_shell_call" => "shell",
            "web_search_call" => "web_search",
            _ => payload.get("name").and_then(Value::as_str).unwrap_or("?"),
        };
        let name = clip(name, 40);
        let target = codex_target(&name, payload);
        let base = &mut self.base;
        base.tools += 1;
        base.note_tool(&name, target.clone(), at);
        base.event(Event {
            at,
            kind: EventKind::Tool,
            name: Some(name.clone()),
            text: target.clone(),
        });
        base.activity = Some(Activity::Tool { name, target });
    }
}

fn number(value: &Value, key: &str) -> Option<u64> {
    value.get(key).and_then(Value::as_u64)
}

fn sum(value: &Value, keys: &[&str]) -> u64 {
    keys.iter().filter_map(|k| number(value, k)).sum()
}

fn window_of(value: &Value) -> Option<u64> {
    number(value, "model_context_window").filter(|&n| n > 0)
}

/// `{used_percent, window_minutes, resets_at}`; older versions wrote `resets_in_seconds` instead,
/// counted from the record's time.
fn codex_window(value: &Value, at: i64) -> Option<CodexWindow> {
    let used = value.get("used_percent").and_then(Value::as_f64)?;
    let resets_at = value
        .get("resets_at")
        .and_then(Value::as_i64)
        .map(|s| if s > 100_000_000_000 { s } else { s * 1000 })
        .or_else(|| {
            let seconds = value.get("resets_in_seconds").and_then(Value::as_i64)?;
            (at > 0).then(|| at + seconds * 1000)
        });
    Some(CodexWindow {
        used_percentage: used.clamp(0.0, 100.0),
        window_minutes: number(value, "window_minutes"),
        resets_at,
    })
}

/// What a Codex tool works on: the command it runs, the file a patch changes, what it searches.
/// Arguments come as a JSON text (`function_call`) or free text (`custom_tool_call`).
fn codex_target(name: &str, payload: &Value) -> Option<String> {
    let command = |value: &Value| -> Option<String> {
        match value {
            Value::String(text) => Some(text.clone()),
            // `["bash", "-lc", "<script>"]`: the script is what was run.
            Value::Array(parts) => {
                let words: Vec<&str> = parts.iter().filter_map(Value::as_str).collect();
                match words.as_slice() {
                    [_, flag, script] if flag.starts_with('-') && flag.ends_with('c') => {
                        Some((*script).to_owned())
                    }
                    _ => Some(words.join(" ")),
                }
            }
            _ => None,
        }
    };
    let text = if let Some(input) = payload.get("input").and_then(Value::as_str) {
        patched_file(input).unwrap_or_else(|| input.to_owned())
    } else if let Some(action) = payload.get("action") {
        action
            .get("command")
            .and_then(command)
            .or_else(|| action.get("query")?.as_str().map(str::to_owned))?
    } else {
        let arguments = payload.get("arguments").and_then(Value::as_str)?;
        let arguments: Value = serde_json::from_str(arguments).ok()?;
        ["cmd", "command"]
            .iter()
            .find_map(|key| arguments.get(*key).and_then(command))
            .or_else(|| tool_target(name, &arguments))
            .or_else(|| {
                ["path", "file_path", "url", "query", "pattern"]
                    .iter()
                    .find_map(|key| arguments.get(*key)?.as_str().map(str::to_owned))
            })?
    };
    let text = text.trim();
    (!text.is_empty()).then(|| clip(text, 160))
}

/// The first file an `apply_patch` input changes.
fn patched_file(input: &str) -> Option<String> {
    input.lines().find_map(|line| {
        ["*** Update File: ", "*** Add File: ", "*** Delete File: "]
            .iter()
            .find_map(|mark| line.strip_prefix(mark))
            .map(|path| path.trim().to_owned())
    })
}

#[cfg(test)]
mod tests;

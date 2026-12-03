//! What one transcript (`<sessionId>.jsonl`, or a subagent's) says, built up line by line.

use crate::lines::parse_timestamp;
use crate::session_file::clip;
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, VecDeque};

const EVENTS: usize = 40;
const RECENT_TOOLS: usize = 24;
const COUNTED_IDS: usize = 4096;
/// Token buckets of ten seconds, half an hour back.
pub const BUCKET_MS: i64 = 10_000;
pub const BUCKETS: usize = 180;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Activity {
    None,
    /// The model is working: after a prompt, a tool result, or while it writes.
    Thinking,
    Tool {
        name: String,
        target: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum EventKind {
    Prompt,
    Tool,
    ToolError,
    Compact,
    SubagentStart,
    SubagentEnd,
    Waiting,
    RateLimited,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub at: i64,
    pub kind: EventKind,
    /// A tool or agent name, when there is one.
    pub name: Option<String>,
    /// User data: a path, a command's first line, a prompt's first line.
    pub text: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tokens {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_creation: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ToolUse {
    pub name: String,
    pub target: Option<String>,
    pub error: bool,
    pub at: i64,
}

#[derive(Debug, Default)]
pub struct TranscriptStats {
    pub model: Option<String>,
    pub context_used: u64,
    pub max_context_seen: u64,
    pub tokens: Tokens,
    pub cost_usd: Option<f64>,
    pub tools: u32,
    pub errors: u32,
    pub compactions: u32,
    pub last_prompt: Option<String>,
    pub title: Option<String>,
    pub git_branch: Option<String>,
    pub last_activity: Option<i64>,
    pub activity: Option<Activity>,
    /// The last answer ended its turn: the session waits for the user.
    pub turn_ended: bool,
    pub rate_limited_until: Option<i64>,
    pub events: VecDeque<Event>,
    pub recent_tools: VecDeque<ToolUse>,
    /// Files the session wrote, newest last, for the conflict check.
    pub edited: VecDeque<(String, i64)>,
    buckets: VecDeque<(i64, u64)>,
    open_tools: HashMap<String, (String, Option<String>)>,
    counted: HashMap<String, u64>,
    counted_order: VecDeque<String>,
}

impl TranscriptStats {
    pub fn record(&mut self, line: &[u8]) {
        let Ok(value) = serde_json::from_slice::<Value>(line) else {
            return;
        };
        let at = value
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(parse_timestamp);
        if let Some(at) = at {
            self.last_activity = Some(self.last_activity.map_or(at, |last| last.max(at)));
        }
        if let Some(branch) = value
            .get("gitBranch")
            .and_then(Value::as_str)
            .filter(|b| !b.is_empty())
        {
            self.git_branch = Some(branch.to_owned());
        }
        let at = at.or(self.last_activity).unwrap_or(0);
        match value.get("type").and_then(Value::as_str) {
            Some("assistant") => self.assistant(&value, at),
            Some("user") => self.user(&value, at),
            Some("last-prompt") => {
                if let Some(text) = value.get("lastPrompt").and_then(Value::as_str) {
                    self.last_prompt = Some(clip(text, 200));
                }
            }
            Some("ai-title") => {
                if let Some(text) = value.get("aiTitle").and_then(Value::as_str) {
                    self.title = Some(clip(text, 120));
                }
            }
            Some("system")
                if value.get("subtype").and_then(Value::as_str) == Some("compact_boundary") =>
            {
                self.compactions += 1;
                if let Some(post) = value
                    .pointer("/compactMetadata/postTokens")
                    .and_then(Value::as_u64)
                {
                    self.context_used = post;
                }
                self.event(Event {
                    at,
                    kind: EventKind::Compact,
                    name: None,
                    text: None,
                });
            }
            Some("cost-state") => {
                self.cost_usd = value
                    .get("totalCostUSD")
                    .and_then(Value::as_f64)
                    .or(self.cost_usd);
            }
            _ => {}
        }
    }

    fn assistant(&mut self, value: &Value, at: i64) {
        let Some(message) = value.get("message") else {
            return;
        };
        if let Some(model) = message
            .get("model")
            .and_then(Value::as_str)
            .filter(|m| !m.starts_with('<'))
        {
            self.model = Some(model.to_owned());
        }
        if let Some(usage) = message.get("usage") {
            let field = |name: &str| usage.get(name).and_then(Value::as_u64).unwrap_or(0);
            let (input, creation, read, output) = (
                field("input_tokens"),
                field("cache_creation_input_tokens"),
                field("cache_read_input_tokens"),
                field("output_tokens"),
            );
            let sidechain = value
                .get("isSidechain")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if !sidechain && input + creation + read > 0 {
                self.context_used = input + creation + read;
                self.max_context_seen = self.max_context_seen.max(self.context_used);
            }
            let id = message
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned();
            let added = self.count(id, input, creation, read, output);
            self.add_tokens(at, added);
        }
        if let Some(limits) = value.get("quotaLimits")
            && limits.get("status").and_then(Value::as_str) == Some("rejected")
        {
            let until = limits
                .get("resetsAt")
                .and_then(Value::as_i64)
                .map(|s| s * 1000);
            if until.is_some() && until != self.rate_limited_until {
                self.event(Event {
                    at,
                    kind: EventKind::RateLimited,
                    name: None,
                    text: None,
                });
            }
            self.rate_limited_until = until;
        }
        let mut used_tool = false;
        for block in message
            .get("content")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            if block.get("type").and_then(Value::as_str) != Some("tool_use") {
                continue;
            }
            let name = block
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("?")
                .to_owned();
            let target = block
                .get("input")
                .and_then(|input| tool_target(&name, input));
            if let Some(id) = block.get("id").and_then(Value::as_str) {
                if self.open_tools.len() > 256 {
                    self.open_tools.clear();
                }
                self.open_tools
                    .insert(id.to_owned(), (name.clone(), target.clone()));
            }
            self.tools += 1;
            used_tool = true;
            if matches!(
                name.as_str(),
                "Edit" | "Write" | "MultiEdit" | "NotebookEdit"
            ) && let Some(path) = &target
            {
                push_bounded(&mut self.edited, (path.clone(), at), RECENT_TOOLS);
            }
            push_bounded(
                &mut self.recent_tools,
                ToolUse {
                    name: name.clone(),
                    target: target.clone(),
                    error: false,
                    at,
                },
                RECENT_TOOLS,
            );
            self.event(Event {
                at,
                kind: EventKind::Tool,
                name: Some(name.clone()),
                text: target.clone(),
            });
            self.activity = Some(Activity::Tool { name, target });
        }
        if !used_tool {
            self.activity = Some(Activity::Thinking);
        }
        self.turn_ended = message.get("stop_reason").and_then(Value::as_str) == Some("end_turn");
    }

    fn user(&mut self, value: &Value, at: i64) {
        let Some(content) = value.pointer("/message/content") else {
            return;
        };
        let meta = value
            .get("isMeta")
            .and_then(Value::as_bool)
            .unwrap_or(false)
            || value
                .get("isCompactSummary")
                .and_then(Value::as_bool)
                .unwrap_or(false);
        self.turn_ended = false;
        if let Some(text) = content.as_str() {
            if !meta {
                self.prompt(text, at);
            }
            return;
        }
        for block in content.as_array().into_iter().flatten() {
            match block.get("type").and_then(Value::as_str) {
                Some("tool_result") => {
                    let id = block
                        .get("tool_use_id")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    let (name, target) = self
                        .open_tools
                        .remove(id)
                        .unwrap_or_else(|| ("?".into(), None));
                    if block
                        .get("is_error")
                        .and_then(Value::as_bool)
                        .unwrap_or(false)
                    {
                        self.errors += 1;
                        if let Some(last) = self
                            .recent_tools
                            .iter_mut()
                            .rev()
                            .find(|t| t.name == name && t.target == target)
                        {
                            last.error = true;
                        }
                        self.event(Event {
                            at,
                            kind: EventKind::ToolError,
                            name: Some(name),
                            text: target,
                        });
                    }
                    self.activity = Some(Activity::Thinking);
                }
                Some("text") if !meta => {
                    if let Some(text) = block.get("text").and_then(Value::as_str) {
                        self.prompt(text, at);
                    }
                }
                _ => {}
            }
        }
    }

    fn prompt(&mut self, text: &str, at: i64) {
        // Commands and hook output come back as tagged text; they are not what the user asked.
        if text.trim_start().starts_with('<') {
            return;
        }
        let text = clip(text, 200);
        self.last_prompt = Some(text.clone());
        self.activity = Some(Activity::Thinking);
        self.event(Event {
            at,
            kind: EventKind::Prompt,
            name: None,
            text: Some(text),
        });
    }

    /// Tokens one answer adds. An answer is written as several records with the same message ID;
    /// input counts once and output grows to its final value.
    fn count(&mut self, id: String, input: u64, creation: u64, read: u64, output: u64) -> u64 {
        let previous = self.counted.get(&id).copied();
        let fresh = previous.is_none();
        let output_added = output.saturating_sub(previous.unwrap_or(0));
        if !id.is_empty() {
            if fresh {
                self.counted_order.push_back(id.clone());
                if self.counted_order.len() > COUNTED_IDS
                    && let Some(old) = self.counted_order.pop_front()
                {
                    self.counted.remove(&old);
                }
            }
            self.counted.insert(id, previous.unwrap_or(0).max(output));
        }
        self.tokens.output += output_added;
        if fresh {
            self.tokens.input += input;
            self.tokens.cache_creation += creation;
            self.tokens.cache_read += read;
            input + creation + output_added
        } else {
            output_added
        }
    }

    fn add_tokens(&mut self, at: i64, amount: u64) {
        if amount == 0 || at == 0 {
            return;
        }
        let bucket = at.div_euclid(BUCKET_MS);
        match self.buckets.iter_mut().rev().find(|(b, _)| *b == bucket) {
            Some((_, total)) => *total += amount,
            None => {
                self.buckets.push_back((bucket, amount));
                self.buckets.make_contiguous().sort_by_key(|(b, _)| *b);
                while self.buckets.len() > BUCKETS {
                    self.buckets.pop_front();
                }
            }
        }
    }

    /// New tokens per ten-second bucket, oldest first, ending at the bucket of `now`.
    pub fn series(&self, now: i64) -> Vec<u64> {
        let last = now.div_euclid(BUCKET_MS);
        let first = last - BUCKETS as i64 + 1;
        let mut out = vec![0; BUCKETS];
        for &(bucket, total) in &self.buckets {
            if (first..=last).contains(&bucket) {
                out[(bucket - first) as usize] += total;
            }
        }
        out
    }

    pub fn event(&mut self, event: Event) {
        push_bounded(&mut self.events, event, EVENTS);
    }
}

fn push_bounded<T>(queue: &mut VecDeque<T>, item: T, max: usize) {
    queue.push_back(item);
    while queue.len() > max {
        queue.pop_front();
    }
}

/// What a tool works on, as one short line: a path, a command, a pattern, an address.
pub fn tool_target(name: &str, input: &Value) -> Option<String> {
    let field = |key: &str| {
        input
            .get(key)
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
    };
    let text = match name {
        "Bash" | "PowerShell" => field("command"),
        "Read" | "Edit" | "Write" | "MultiEdit" => field("file_path"),
        "NotebookEdit" => field("notebook_path"),
        "Grep" | "Glob" => field("pattern"),
        "WebFetch" => field("url"),
        "WebSearch" => field("query"),
        "Agent" | "Task" => field("description").or_else(|| field("subagent_type")),
        "Skill" => field("skill"),
        _ => None,
    }?;
    Some(clip(text, 160))
}

#[cfg(test)]
mod tests;

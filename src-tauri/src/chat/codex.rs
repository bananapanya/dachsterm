//! `codex app-server`: JSON-RPC over stdio, one message per line (docs/verification/agent-chat.md,
//! AC.0 and AC.3). Unlike `claude -p`, the app asks and the agent answers by request ID, so the
//! reader keeps what each request was for, the conversation's thread and its running turn. The
//! protocol is marked experimental; anything unrecognised is skipped rather than shown.
use super::{
    approval::Decision,
    event::{Account, ChatEvent, Choice, Limit, Sent},
    graph::Subagents,
    tool_input::{cut, first_line},
};
use crate::ui_text::MessageKey as Msg;
use serde_json::{Value, json};
use std::collections::HashMap;

pub const PROGRAM: &str = "codex";
const MAX_DETAIL: usize = 500;
const MAX_SUMMARY: usize = 200;
const MAX_OUTPUT: usize = 8000;

pub fn arguments() -> Vec<String> {
    vec!["app-server".into()]
}

/// The permission modes offered for this program, by the names the chat uses. Codex has no
/// edit-only or plan mode; it has a read-only sandbox instead (design §3).
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
enum Mode {
    /// Asks before leaving the workspace sandbox.
    #[default]
    Default,
    ReadOnly,
    /// A reviewer agent answers the approvals instead of the user.
    Auto,
    /// No sandbox and no approvals.
    Bypass,
}

impl Mode {
    fn of(name: &str) -> Option<Self> {
        Some(match name {
            "default" => Self::Default,
            "readOnly" => Self::ReadOnly,
            "auto" => Self::Auto,
            "bypassPermissions" => Self::Bypass,
            _ => return None,
        })
    }
    fn name(self) -> &'static str {
        match self {
            Self::Default => "default",
            Self::ReadOnly => "readOnly",
            Self::Auto => "auto",
            Self::Bypass => "bypassPermissions",
        }
    }
    /// Whether the agent's commands run in a sandbox.
    fn sandboxed(self) -> bool {
        self != Self::Bypass
    }
    /// The thread's sandbox, for a mode chosen before the conversation started (AC.6).
    fn sandbox_mode(self) -> &'static str {
        match self {
            Self::Default | Self::Auto => "workspace-write",
            Self::ReadOnly => "read-only",
            Self::Bypass => "danger-full-access",
        }
    }
    /// `turn/start` overrides, which hold for that turn and the ones after it.
    fn settings(self) -> Value {
        let workspace = json!({
            "type": "workspaceWrite", "writableRoots": [], "networkAccess": false,
            "excludeTmpdirEnvVar": false, "excludeSlashTmp": false,
        });
        let (approval, reviewer, sandbox) = match self {
            Self::Default => ("on-request", "user", workspace),
            Self::ReadOnly => (
                "on-request",
                "user",
                json!({ "type": "readOnly", "networkAccess": false }),
            ),
            Self::Auto => ("on-request", "auto_review", workspace),
            Self::Bypass => ("never", "user", json!({ "type": "dangerFullAccess" })),
        };
        json!({ "approvalPolicy": approval, "approvalsReviewer": reviewer, "sandboxPolicy": sandbox })
    }
}

/// What one of the app's requests was, so its answer can be read.
#[derive(Clone, Copy, Debug)]
enum Asked {
    Initialize,
    Thread,
    Account,
    Models,
    Limits,
    /// `steering` when a turn was running: the message joins it instead of starting one.
    Turn {
        steering: bool,
    },
    Interrupt,
}

/// Token totals of the thread, for what one turn used.
#[derive(Clone, Copy, Default)]
struct Tokens {
    input: u64,
    cached: u64,
    cache_write: u64,
    output: u64,
}

impl Tokens {
    fn of(breakdown: &Value) -> Self {
        let count = |key: &str| breakdown[key].as_u64().unwrap_or_default();
        Self {
            input: count("inputTokens"),
            cached: count("cachedInputTokens"),
            cache_write: count("cacheWriteInputTokens"),
            output: count("outputTokens"),
        }
    }
}

/// Turns output lines into chat events and builds the app's requests, which need the thread and
/// the turn the output named.
#[derive(Default)]
pub struct Reader {
    next: u64,
    asked: HashMap<u64, Asked>,
    thread: Option<String>,
    turn: Option<String>,
    model: String,
    /// The user's choices for the next turns. Codex takes them with each `turn/start`.
    chosen: Option<String>,
    effort: Option<String>,
    mode: Mode,
    account: Option<Account>,
    total: Tokens,
    at_turn_start: Tokens,
    /// The tool call that started each subagent thread, and the subagents still running, by their
    /// threads (AC.7).
    spawned: HashMap<String, String>,
    agents: Subagents,
    /// The files of each change, for its approval card, which names only the change.
    changes: HashMap<String, String>,
    sent: Sent,
    /// The thread the conversation continues instead of starting one (AC.9).
    resume: Option<String>,
    /// The agent runs on an SSH server, where a Linux sandbox may be unusable (AC.3).
    server: bool,
    /// The sandbox guidance was given; it comes once a chat.
    guided: bool,
    /// The plan the agent keeps for the turn, shown as its to-do list.
    todos: super::todos::Todos,
}

fn text(value: &Value, key: &str) -> String {
    value[key].as_str().unwrap_or_default().to_string()
}

/// A usage window by its length; the chat names the five-hour and weekly ones.
fn limit(window: &Value) -> Option<Limit> {
    let name = match window["windowDurationMins"].as_u64() {
        Some(300) => "five_hour".to_string(),
        Some(10080) => "seven_day".to_string(),
        Some(minutes) if minutes % 1440 == 0 => {
            Msg::NATIVE_CODEX_DAYS.format(&[("value1", &(minutes / 1440))])
        }
        Some(minutes) if minutes % 60 == 0 => {
            Msg::NATIVE_CODEX_HOURS.format(&[("value1", &(minutes / 60))])
        }
        Some(minutes) => Msg::NATIVE_CODEX_MINUTE.format(&[("minutes", &minutes)]),
        None => Msg::NATIVE_CODEX_USAGE.to_string(),
    };
    Some(Limit {
        name,
        percent: window["usedPercent"].as_f64()?,
        resets_at: window["resetsAt"]
            .as_u64()
            .map(|at| at.to_string())
            .unwrap_or_default(),
    })
}

fn limits(snapshot: &Value) -> Vec<Limit> {
    ["primary", "secondary"]
        .iter()
        .filter_map(|key| limit(&snapshot[key]))
        .collect()
}

fn models(list: &Value) -> Vec<Choice> {
    list.as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["hidden"] != true && m["model"].is_string())
        .map(|m| Choice {
            value: text(m, "model"),
            label: text(m, "displayName"),
            detail: cut(&text(m, "description"), MAX_SUMMARY),
            hint: text(m, "model"),
            levels: m["supportedReasoningEfforts"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|e| e["reasoningEffort"].as_str().map(String::from))
                .collect(),
        })
        .collect()
}

/// The reply to one of the agent's requests, from what the card kept of it.
pub fn answer_message(input: &Value, decision: Decision) -> String {
    // Codex's answers carry no words; a refusal's note stays with the card.
    let deny = matches!(decision, Decision::Deny(_));
    let result = match input["method"].as_str().unwrap_or_default() {
        "item/tool/requestUserInput" => {
            let answers = match decision {
                // The card names a question by its text; the agent by its ID.
                Decision::Answer(answers) => input["questions"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|q| {
                        // One choice a question, so a label with a comma in it stays whole.
                        let chosen = answers.get(q["question"].as_str()?)?;
                        Some((
                            q["id"].as_str()?.to_string(),
                            json!({ "answers": [chosen] }),
                        ))
                    })
                    .collect(),
                _ => serde_json::Map::new(),
            };
            json!({ "answers": answers })
        }
        "item/permissions/requestApproval" => json!({
            "permissions": if deny { json!({}) } else { input["permissions"].clone() },
            "scope": "turn",
        }),
        "mcpServer/elicitation/request" => json!({
            "action": if deny { "decline" } else { "accept" },
            "content": null,
            "_meta": null,
        }),
        _ => json!({ "decision": if deny { "decline" } else { "accept" } }),
    };
    json!({ "id": input["id"], "result": result }).to_string()
}

impl Reader {
    fn request(&mut self, asked: Asked, method: &str, params: Value) -> String {
        self.next += 1;
        self.asked.insert(self.next, asked);
        json!({ "id": self.next, "method": method, "params": params }).to_string()
    }

    /// The lines that start a conversation, in order. The agent handles them one after another.
    pub fn opening(&mut self) -> Vec<String> {
        let client = json!({
            "clientInfo": { "name": "dachsterm", "title": "DachsTerm", "version": env!("CARGO_PKG_VERSION") },
            "capabilities": null,
        });
        let mode = self.mode.settings();
        let mut thread = json!({
            "approvalPolicy": mode["approvalPolicy"],
            "approvalsReviewer": mode["approvalsReviewer"],
            "sandbox": self.mode.sandbox_mode(),
        });
        // Resuming answers as starting does, with the thread it continues.
        let method = match &self.resume {
            Some(id) => {
                thread["threadId"] = json!(id);
                "thread/resume"
            }
            None => "thread/start",
        };
        vec![
            self.request(Asked::Initialize, "initialize", client),
            json!({ "method": "initialized" }).to_string(),
            self.request(Asked::Thread, method, thread),
            self.request(Asked::Account, "account/read", json!({})),
            self.request(Asked::Models, "model/list", json!({})),
        ]
    }

    /// Continues `thread` instead of starting a conversation, from the next `opening`.
    pub fn resume(&mut self, thread: &str) {
        self.resume = Some(thread.to_string());
    }

    /// One user message. During a turn the agent adds it to that turn (AC.3 measurement).
    pub fn user_message(&mut self, message: &str) -> Result<String, String> {
        let thread = self
            .thread
            .clone()
            .ok_or(Msg::NATIVE_CODEX_AGENT_IS_STILL_STARTING_PLEASE.text())?;
        self.sent.push(message);
        let mut params = self.mode.settings();
        params["threadId"] = json!(thread);
        params["input"] = json!([{ "type": "text", "text": message, "text_elements": [] }]);
        if let Some(model) = &self.chosen {
            params["model"] = json!(model);
        }
        if let Some(effort) = &self.effort {
            params["effort"] = json!(effort);
        }
        let steering = self.turn.is_some();
        Ok(self.request(Asked::Turn { steering }, "turn/start", params))
    }

    /// Stops the running turn, or nothing when none runs.
    pub fn interrupt_message(&mut self) -> Option<String> {
        let params = json!({ "threadId": self.thread.clone()?, "turnId": self.turn.clone()? });
        Some(self.request(Asked::Interrupt, "turn/interrupt", params))
    }

    pub fn usage_message(&mut self) -> String {
        self.request(Asked::Limits, "account/rateLimits/read", Value::Null)
    }

    /// The agent runs on an SSH server (AC.3).
    pub fn on_server(&mut self) {
        self.server = true;
    }

    /// The model for the next turns. Codex lists models by plain names.
    pub fn set_model(&mut self, model: &str) -> Result<(), &'static str> {
        let fine = !model.is_empty()
            && model.len() <= 64
            && model
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
        if !fine {
            return Err(Msg::NATIVE_CODEX_PLEASE_VERIFY_THE_MODEL_NAME.text());
        }
        self.chosen = Some(model.to_string());
        Ok(())
    }

    pub fn set_effort(&mut self, level: &str) -> Result<ChatEvent, &'static str> {
        if level.is_empty() || level.len() > 16 || !level.chars().all(|c| c.is_ascii_lowercase()) {
            return Err(Msg::NATIVE_CODEX_UNKNOWN_EFFORT_LEVEL.text());
        }
        self.effort = Some(level.to_string());
        Ok(ChatEvent::Effort {
            level: level.into(),
        })
    }

    pub fn set_mode(&mut self, mode: &str) -> Result<ChatEvent, &'static str> {
        self.mode = Mode::of(mode).ok_or(Msg::NATIVE_CODEX_UNKNOWN_PERMISSION_MODE.text())?;
        Ok(ChatEvent::Mode {
            mode: self.mode.name().into(),
        })
    }

    pub fn read(&mut self, line: &str) -> Vec<ChatEvent> {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            return vec![];
        };
        match (value["method"].as_str(), value.get("id")) {
            (Some(method), Some(id)) => self.asks(method, id, &value["params"]),
            (Some(method), None) => self.notified(method, &value["params"]),
            (None, Some(id)) => self.answered(id, &value),
            _ => vec![],
        }
    }

    /// Whether a notification is about the conversation itself rather than a subagent's thread.
    fn main(&self, params: &Value) -> bool {
        self.thread.is_some() && params["threadId"].as_str() == self.thread.as_deref()
    }

    /// A subagent thread's items, as steps of its run (AC.7). Its turns and words show nothing.
    fn subagent_said(&mut self, method: &str, params: &Value) -> Vec<ChatEvent> {
        let thread = params["threadId"].as_str().unwrap_or_default();
        let Some(agent) = self.agents.agent_of(thread) else {
            return vec![];
        };
        // Its prompt is not the user's message, whose echo the reader waits for.
        if params["item"]["type"] == "userMessage" {
            return vec![];
        }
        let events = match method {
            "item/started" => self.item_started(&params["item"]),
            "item/completed" => self.item_completed(&params["item"]),
            _ => return vec![],
        };
        self.agents.steps(&agent, events)
    }

    fn answered(&mut self, id: &Value, value: &Value) -> Vec<ChatEvent> {
        let id = id.as_u64();
        // Output read again from the start answers requests of an earlier run of the app (AC.9).
        // Of those only the thread matters; new requests take IDs after the ones read.
        self.next = self.next.max(id.unwrap_or_default());
        let asked = match id.and_then(|id| self.asked.remove(&id)) {
            Some(asked) => asked,
            None if self.thread.is_none() && value["result"]["thread"]["id"].is_string() => {
                Asked::Thread
            }
            None => return vec![],
        };
        if let Some(error) = value.get("error") {
            let message = cut(
                error["message"]
                    .as_str()
                    .unwrap_or(Msg::NATIVE_CODEX_ERROR.text()),
                MAX_DETAIL,
            );
            return match asked {
                Asked::Thread => vec![ChatEvent::Problem {
                    text: Msg::NATIVE_CODEX_COULD_NOT_START_CONVERSATION
                        .format(&[("message", &message)]),
                }],
                Asked::Turn { steering: false } => vec![ChatEvent::TurnFinished {
                    ok: false,
                    detail: Some(message),
                }],
                Asked::Turn { steering: true } => vec![ChatEvent::Problem {
                    text: Msg::NATIVE_CODEX_COULD_NOT_SEND_MESSAGE.format(&[("message", &message)]),
                }],
                Asked::Interrupt => vec![ChatEvent::Problem {
                    text: Msg::NATIVE_CODEX_COULD_NOT_STOP.format(&[("message", &message)]),
                }],
                // The chat works without these; their indicators stay empty.
                Asked::Initialize | Asked::Account | Asked::Models | Asked::Limits => vec![],
            };
        }
        let result = &value["result"];
        match asked {
            Asked::Thread => {
                let session = text(&result["thread"], "id");
                self.thread = Some(session.clone());
                self.model = text(result, "model");
                // A model or effort chosen at the start goes with the first turn, before any output.
                let model = self.chosen.clone().unwrap_or_else(|| self.model.clone());
                let mut events = vec![
                    ChatEvent::Started {
                        session,
                        model,
                        cwd: text(result, "cwd"),
                    },
                    ChatEvent::Mode {
                        mode: self.mode.name().into(),
                    },
                ];
                if let Some(level) = self
                    .effort
                    .as_deref()
                    .or(result["reasoningEffort"].as_str())
                {
                    events.push(ChatEvent::Effort {
                        level: level.into(),
                    });
                }
                events
            }
            Asked::Account => {
                let account = &result["account"];
                self.account = Some(Account {
                    plan: text(account, "planType"),
                    email: text(account, "email"),
                });
                vec![]
            }
            Asked::Models => vec![ChatEvent::Capabilities {
                models: models(&result["data"]),
                commands: vec![],
                agents: vec![],
                permission_mode: self.mode.name().into(),
                output_style: String::new(),
                styles: vec![],
                account: self.account.clone().unwrap_or(Account {
                    plan: String::new(),
                    email: String::new(),
                }),
            }],
            Asked::Limits => {
                let limits = limits(&result["rateLimits"]);
                if limits.is_empty() {
                    return vec![];
                }
                vec![ChatEvent::Limits { limits }]
            }
            Asked::Turn { steering: false } if result["turn"]["status"] == "inProgress" => {
                // Known here before `turn/started`, so a stop right away reaches the turn.
                self.turn.get_or_insert_with(|| text(&result["turn"], "id"));
                vec![]
            }
            _ => vec![],
        }
    }

    fn notified(&mut self, method: &str, params: &Value) -> Vec<ChatEvent> {
        match method {
            "account/rateLimits/updated" => {
                let limits = limits(&params["rateLimits"]);
                if limits.is_empty() {
                    return vec![];
                }
                vec![ChatEvent::Limits { limits }]
            }
            // Subagents run in threads of their own; their turns and items are theirs (AC.0).
            _ if !self.main(params) => self.subagent_said(method, params),
            "turn/started" => {
                self.turn = Some(text(&params["turn"], "id"));
                self.at_turn_start = self.total;
                vec![]
            }
            "turn/completed" => {
                self.turn = None;
                let turn = &params["turn"];
                let (now, then) = (self.total, self.at_turn_start);
                let usage = ChatEvent::TurnUsage {
                    input: now.input.saturating_sub(then.input),
                    cache_read: now.cached.saturating_sub(then.cached),
                    cache_write: now.cache_write.saturating_sub(then.cache_write),
                    output: now.output.saturating_sub(then.output),
                    cost: 0.0,
                };
                let detail = match turn["status"].as_str() {
                    Some("completed") => None,
                    Some("interrupted") => Some(Msg::NATIVE_CODEX_STOPPED.to_string()),
                    _ => Some(cut(
                        turn["error"]["message"]
                            .as_str()
                            .unwrap_or(Msg::NATIVE_CODEX_FAILED.text()),
                        MAX_DETAIL,
                    )),
                };
                vec![
                    usage,
                    ChatEvent::TurnFinished {
                        ok: detail.is_none(),
                        detail,
                    },
                ]
            }
            "item/agentMessage/delta" => match params["delta"].as_str() {
                Some(delta) if !delta.is_empty() => {
                    vec![ChatEvent::TextDelta { text: delta.into() }]
                }
                _ => vec![],
            },
            "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta" => {
                match params["delta"].as_str() {
                    Some(delta) if !delta.is_empty() => {
                        vec![ChatEvent::ThinkingDelta { text: delta.into() }]
                    }
                    _ => vec![],
                }
            }
            "turn/plan/updated" => self
                .todos
                .replace(&params["plan"], "step")
                .into_iter()
                .collect(),
            "item/started" => self.item_started(&params["item"]),
            "item/completed" => self.item_completed(&params["item"]),
            "thread/tokenUsage/updated" => {
                let usage = &params["tokenUsage"];
                self.total = Tokens::of(&usage["total"]);
                let used = usage["last"]["totalTokens"].as_u64().unwrap_or_default();
                let Some(max) = usage["modelContextWindow"].as_u64().filter(|m| *m > 0) else {
                    return vec![];
                };
                vec![ChatEvent::Context {
                    model: self.model.clone(),
                    percentage: (used.saturating_mul(100) / max).min(100) as u32,
                    used,
                    max,
                    parts: vec![],
                }]
            }
            _ => vec![],
        }
    }
}

mod items;
#[cfg(test)]
mod tests;

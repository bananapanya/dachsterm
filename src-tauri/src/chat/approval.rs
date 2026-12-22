//! Approvals (AC.5). With `--permission-prompt-tool stdio` the agent asks before a tool call that
//! needs one, as a `can_use_tool` control request, and waits. The app answers with the call's own
//! input: allowed as it is, allowed with the user's answers to a question, or refused.
//! Shapes measured with claude 2.1.319 (docs/verification/agent-chat.md).
use super::event::{ChatEvent, Question, QuestionOption};
use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Mutex};

const MAX_TEXT: usize = 2000;
/// What the user says with a refusal, for the agent to read.
const MAX_NOTE: usize = 4000;

/// An approval the agent waits for: the input its answer carries back, and the tool call it is
/// for, whose result ends the wait however it was answered.
pub struct Asked {
    call: String,
    pub input: Value,
}

/// The approvals of one chat that still wait for an answer, by request.
#[derive(Default)]
pub struct Waiting(Mutex<HashMap<String, Asked>>);

impl Waiting {
    /// Keeps up with what the agent says: a request starts waiting, and stops once the call it
    /// was for is over or the turn is. One read back from the log after a restart was answered
    /// before its call ended, and the agent asks nothing across turns.
    pub fn follow(&self, event: &ChatEvent) {
        let mut waiting = self.0.lock().unwrap();
        match event {
            ChatEvent::ApprovalAsked {
                request,
                call,
                input,
                ..
            } => {
                let asked = Asked {
                    call: call.clone(),
                    input: input.clone(),
                };
                waiting.insert(request.clone(), asked);
            }
            ChatEvent::ToolFinished { id, .. } => {
                waiting.retain(|_, asked| asked.call.is_empty() || asked.call != *id);
            }
            ChatEvent::TurnFinished { .. } => waiting.clear(),
            _ => {}
        }
    }

    /// Takes a request out to answer it, so two answers to one request cannot both go.
    pub fn take(&self, request: &str) -> Option<Asked> {
        self.0.lock().unwrap().remove(request)
    }

    /// The answer did not reach the agent, which still waits.
    pub fn put_back(&self, request: String, asked: Asked) {
        self.0.lock().unwrap().insert(request, asked);
    }
}

fn cut(text: &str) -> String {
    text.chars().take(MAX_TEXT).collect()
}

/// The choices of the question tool, which asks the user rather than asking to run something.
fn questions(input: &Value) -> Vec<Question> {
    input["questions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|q| {
            Some(Question {
                question: q["question"].as_str()?.to_string(),
                header: q["header"].as_str().unwrap_or_default().to_string(),
                multi: q["multiSelect"].as_bool().unwrap_or(false),
                options: q["options"]
                    .as_array()?
                    .iter()
                    .filter_map(|o| {
                        Some(QuestionOption {
                            label: o["label"].as_str()?.to_string(),
                            detail: o["description"].as_str().unwrap_or_default().to_string(),
                        })
                    })
                    .collect(),
            })
        })
        .collect()
}

/// A `can_use_tool` request as a chat event. `summary` and `edit` read the input as the step line
/// does, so the card and the step say the same thing.
pub fn asked(
    request_id: &str,
    request: &Value,
    summary: impl Fn(&str, &Value) -> String,
    edit: impl Fn(&str, &Value) -> Option<super::event::Edit>,
) -> ChatEvent {
    let tool = request["tool_name"].as_str().unwrap_or_default();
    let input = &request["input"];
    ChatEvent::ApprovalAsked {
        request: request_id.to_string(),
        call: request["tool_use_id"]
            .as_str()
            .unwrap_or_default()
            .to_string(),
        tool: tool.to_string(),
        summary: summary(tool, input),
        detail: cut(request["description"].as_str().unwrap_or_default()),
        edit: edit(tool, input),
        plan: match tool {
            "ExitPlanMode" => super::tool_input::body_of(tool, input),
            _ => String::new(),
        },
        questions: questions(input),
        input: input.clone(),
    }
}

/// What the user decided. `answers` maps each question to the chosen labels, joined by ", ".
/// A refusal may say why, or what to do instead; the agent reads it and goes on from there.
pub enum Decision {
    Allow,
    Answer(HashMap<String, String>),
    Deny(String),
}

/// Answers an approval the agent is waiting for. `answers` answers the question tool, by question;
/// `note` goes with a refusal.
#[tauri::command]
pub async fn chat_answer(
    state: tauri::State<'_, AppState>,
    id: String,
    request: String,
    allow: bool,
    answers: Option<HashMap<String, String>>,
    note: Option<String>,
) -> Result<()> {
    let chat = state.chats.get(&id)?;
    // Taken out first, so two answers to one request cannot both go.
    let asking = chat
        .asking
        .take(&request)
        .ok_or(Msg::NATIVE_CHAT_THIS_REQUEST_HAS_ALREADY_BEEN.text())?;
    let decision = match (allow, answers) {
        (false, _) => Decision::Deny(note.unwrap_or_default().chars().take(MAX_NOTE).collect()),
        (true, Some(answers)) => Decision::Answer(answers),
        (true, None) => Decision::Allow,
    };
    let line = chat
        .reader
        .lock()
        .unwrap()
        .answer(&request, &asking.input, decision);
    let sent = super::deliver(&state, &id, &line).await;
    if sent.is_err() {
        // The agent still waits: the answer did not reach it, and the user can give it again.
        chat.asking.put_back(request, asking);
    }
    sent
}

/// The control response for a request, given the input the agent asked with.
pub fn answer_message(request_id: &str, input: &Value, decision: Decision) -> String {
    let response = match decision {
        Decision::Allow => json!({ "behavior": "allow", "updatedInput": input }),
        Decision::Answer(answers) => {
            let mut input = input.clone();
            if let Some(fields) = input.as_object_mut() {
                fields.insert("answers".into(), json!(answers));
            }
            json!({ "behavior": "allow", "updatedInput": input })
        }
        Decision::Deny(note) if note.trim().is_empty() => {
            json!({ "behavior": "deny", "message": Msg::NATIVE_APPROVAL_THE_USER_REJECTED_THE_ACTION.text() })
        }
        Decision::Deny(note) => json!({
            "behavior": "deny",
            "message": Msg::NATIVE_APPROVAL_THE_USER_REJECTED_AND_SAID.format(&[("note", &note.trim())]),
        }),
    };
    json!({
        "type": "control_response",
        "response": { "subtype": "success", "request_id": request_id, "response": response },
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn question_request() -> Value {
        json!({
            "subtype": "can_use_tool",
            "tool_name": "AskUserQuestion",
            "input": { "questions": [{
                "question": "Which colour?", "header": "Colour", "multiSelect": false,
                "options": [{ "label": "Red", "description": "Pick Red" }, { "label": "Blue" }]
            }]},
            "tool_use_id": "t1"
        })
    }

    #[test]
    fn reads_a_question_and_answers_it_in_its_input() {
        let ChatEvent::ApprovalAsked {
            call,
            questions,
            input,
            ..
        } = asked("r1", &question_request(), |_, _| String::new(), |_, _| None)
        else {
            panic!();
        };
        assert_eq!(call, "t1");
        assert_eq!(questions[0].options[1].label, "Blue");
        let answers = HashMap::from([("Which colour?".to_string(), "Blue".to_string())]);
        let line: Value =
            serde_json::from_str(&answer_message("r1", &input, Decision::Answer(answers))).unwrap();
        let response = &line["response"]["response"];
        assert_eq!(line["response"]["request_id"], "r1");
        assert_eq!(response["behavior"], "allow");
        assert_eq!(response["updatedInput"]["answers"]["Which colour?"], "Blue");
        assert_eq!(response["updatedInput"]["questions"][0]["header"], "Colour");
    }

    #[test]
    fn allows_with_the_same_input_or_refuses() {
        let input = json!({ "command": "rm -rf build" });
        let allow: Value =
            serde_json::from_str(&answer_message("r2", &input, Decision::Allow)).unwrap();
        assert_eq!(allow["response"]["response"]["updatedInput"], input);
        let refuse = |note: &str| -> Value {
            let line = answer_message("r2", &input, Decision::Deny(note.into()));
            serde_json::from_str::<Value>(&line).unwrap()["response"]["response"].clone()
        };
        assert_eq!(refuse("")["behavior"], "deny");
        assert_eq!(refuse("  ")["message"], refuse("")["message"]);
        let said = refuse(" use npm ci instead ");
        assert_eq!(said["behavior"], "deny");
        let message = said["message"].as_str().unwrap();
        assert!(message.ends_with("use npm ci instead"), "{message}");
    }

    #[test]
    fn a_plan_to_carry_out_comes_with_its_request() {
        let plan = |tool: &str| {
            let request = json!({ "tool_name": tool, "input": { "plan": "# Plan\n1. do" } });
            match asked("r3", &request, |_, _| String::new(), |_, _| None) {
                ChatEvent::ApprovalAsked { plan, .. } => plan,
                other => panic!("{other:?}"),
            }
        };
        assert_eq!(plan("ExitPlanMode"), "# Plan\n1. do");
        assert_eq!(plan("Bash"), "");
    }
    #[test]
    fn a_request_waits_until_its_call_or_the_turn_is_over() {
        let ask = |request: &str| {
            asked(
                request,
                &question_request(),
                |_, _| String::new(),
                |_, _| None,
            )
        };
        let waiting = Waiting::default();
        waiting.follow(&ask("r1"));
        // Another call's result leaves it waiting; taken once, it is not there twice.
        waiting.follow(&ChatEvent::ToolFinished {
            id: "t0".into(),
            ok: true,
            output: String::new(),
        });
        let taken = waiting.take("r1").unwrap();
        assert!(waiting.take("r1").is_none());
        // An answer that could not be sent can be given again.
        waiting.put_back("r1".into(), taken);
        waiting.follow(&ChatEvent::ToolFinished {
            id: "t1".into(),
            ok: false,
            output: String::new(),
        });
        assert!(waiting.take("r1").is_none());
        waiting.follow(&ask("r2"));
        waiting.follow(&ChatEvent::TurnFinished {
            ok: true,
            detail: None,
        });
        assert!(waiting.take("r2").is_none());
    }
}

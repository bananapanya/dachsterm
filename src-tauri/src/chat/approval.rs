//! Approvals (AC.5). With `--permission-prompt-tool stdio` the agent asks before a tool call that
//! needs one, as a `can_use_tool` control request, and waits. The app answers with the call's own
//! input: allowed as it is, allowed with the user's answers to a question, or refused.
//! Shapes measured with claude 2.1.319 (docs/verification/agent-chat.md).
use super::event::{ChatEvent, Question, QuestionOption};
use crate::ui_text::MessageKey as Msg;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Mutex};

const MAX_TEXT: usize = 2000;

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
        questions: questions(input),
        input: input.clone(),
    }
}

/// What the user decided. `answers` maps each question to the chosen labels, joined by ", ".
pub enum Decision {
    Allow,
    Answer(HashMap<String, String>),
    Deny,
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
        Decision::Deny => {
            json!({ "behavior": "deny", "message": Msg::NATIVE_APPROVAL_THE_USER_REJECTED_THE_ACTION.text() })
        }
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
        let deny: Value =
            serde_json::from_str(&answer_message("r2", &input, Decision::Deny)).unwrap();
        assert_eq!(deny["response"]["response"]["behavior"], "deny");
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

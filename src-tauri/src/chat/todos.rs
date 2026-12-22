//! The agent's own to-do list, as the chat shows it. The Claude CLI keeps one in two ways,
//! depending on its version: `TodoWrite` gives the whole list each time, and `TaskCreate` with
//! `TaskUpdate` change one entry by its number. Codex gives its plan whole (`turn/plan/updated`).
use super::event::{ChatEvent, Todo, TodoStatus};
use super::tool_input::{MAX_SUMMARY, cut};
use serde_json::Value;

/// A list longer than this is cut: it is a glance at the work, not its record.
const MAX_TODOS: usize = 200;

struct Entry {
    /// The number the agent names it by, once known. `TaskCreate` tells it in its result.
    id: String,
    /// The call that made it, until its result names it.
    call: String,
    todo: Todo,
}

#[derive(Default)]
pub struct Todos {
    entries: Vec<Entry>,
    /// The numbers given so far, for a result that does not name one.
    made: u64,
}

fn status_of(name: &str) -> Option<TodoStatus> {
    match name {
        "pending" => Some(TodoStatus::Pending),
        "in_progress" | "inProgress" => Some(TodoStatus::Running),
        "completed" => Some(TodoStatus::Done),
        _ => None,
    }
}

fn todo(text: &str, status: TodoStatus) -> Todo {
    Todo {
        text: cut(text.trim(), MAX_SUMMARY),
        status,
    }
}

/// The number in `Task #3 created successfully`, as the CLI's result says it.
fn number_in(output: &str) -> Option<String> {
    let after = output.split_once('#')?.1;
    let digits: String = after.chars().take_while(char::is_ascii_digit).collect();
    (!digits.is_empty()).then_some(digits)
}

impl Todos {
    fn event(&self) -> ChatEvent {
        ChatEvent::Todos {
            items: self.entries.iter().map(|e| e.todo.clone()).collect(),
        }
    }

    /// The whole list at once: `list` holds objects with the text under `text_key`.
    pub fn replace(&mut self, list: &Value, text_key: &str) -> Option<ChatEvent> {
        let list = list.as_array()?;
        self.entries = list
            .iter()
            .take(MAX_TODOS)
            .filter_map(|item| {
                let status = status_of(item["status"].as_str()?)?;
                Some(Entry {
                    id: String::new(),
                    call: String::new(),
                    todo: todo(item[text_key].as_str()?, status),
                })
            })
            .collect();
        Some(self.event())
    }

    /// A tool call of the conversation's agent. None when it is not about the list.
    pub fn called(&mut self, call: &str, name: &str, input: &Value) -> Option<ChatEvent> {
        match name {
            "TodoWrite" => self.replace(&input["todos"], "content"),
            "TaskCreate" => {
                if self.entries.len() >= MAX_TODOS {
                    return None;
                }
                self.entries.push(Entry {
                    id: String::new(),
                    call: call.to_string(),
                    todo: todo(input["subject"].as_str()?, TodoStatus::Pending),
                });
                Some(self.event())
            }
            "TaskUpdate" => {
                let id = match &input["taskId"] {
                    Value::String(id) => id.clone(),
                    Value::Number(id) => id.to_string(),
                    _ => return None,
                };
                let at = self.entries.iter().position(|e| e.id == id)?;
                if input["status"] == "deleted" {
                    self.entries.remove(at);
                    return Some(self.event());
                }
                let entry = &mut self.entries[at];
                if let Some(status) = input["status"].as_str().and_then(status_of) {
                    entry.todo.status = status;
                }
                if let Some(subject) = input["subject"].as_str() {
                    entry.todo.text = cut(subject.trim(), MAX_SUMMARY);
                }
                Some(self.event())
            }
            _ => None,
        }
    }

    /// A tool call's result. One that made an entry names it; a failed one made none.
    pub fn finished(&mut self, call: &str, ok: bool, output: &str) -> Option<ChatEvent> {
        let at = self
            .entries
            .iter()
            .position(|e| !e.call.is_empty() && e.call == call)?;
        if !ok {
            self.entries.remove(at);
            return Some(self.event());
        }
        self.made += 1;
        let id = number_in(output).unwrap_or_else(|| self.made.to_string());
        self.made = self.made.max(id.parse().unwrap_or_default());
        let entry = &mut self.entries[at];
        entry.id = id;
        entry.call.clear();
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn list(event: Option<ChatEvent>) -> Vec<(String, TodoStatus)> {
        match event {
            Some(ChatEvent::Todos { items }) => {
                items.into_iter().map(|t| (t.text, t.status)).collect()
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_written_list_replaces_the_one_before() {
        let mut todos = Todos::default();
        let first = todos.called(
            "c1",
            "TodoWrite",
            &json!({ "todos": [
                { "content": "read", "status": "completed", "activeForm": "Reading" },
                { "content": "write", "status": "in_progress", "activeForm": "Writing" },
                { "content": "odd", "status": "unknown" },
            ]}),
        );
        assert_eq!(
            list(first),
            [
                ("read".to_string(), TodoStatus::Done),
                ("write".to_string(), TodoStatus::Running)
            ]
        );
        let second = todos.called("c2", "TodoWrite", &json!({ "todos": [] }));
        assert!(list(second).is_empty());
    }

    #[test]
    fn entries_made_one_by_one_are_changed_by_the_number_their_result_gave() {
        let mut todos = Todos::default();
        todos.called("c1", "TaskCreate", &json!({ "subject": "first" }));
        todos.called("c2", "TaskCreate", &json!({ "subject": "second" }));
        // An update before the result names the entry finds nothing to change.
        assert!(
            todos
                .called(
                    "u0",
                    "TaskUpdate",
                    &json!({ "taskId": "1", "status": "completed" })
                )
                .is_none()
        );
        assert!(
            todos
                .finished("c1", true, "Task #1 created successfully: first")
                .is_none()
        );
        // A result without a number takes the next one.
        assert!(todos.finished("c2", true, "ok").is_none());
        let running = todos.called(
            "u1",
            "TaskUpdate",
            &json!({ "taskId": "2", "status": "in_progress", "subject": "second, renamed" }),
        );
        assert_eq!(
            list(running),
            [
                ("first".to_string(), TodoStatus::Pending),
                ("second, renamed".to_string(), TodoStatus::Running)
            ]
        );
        let gone = todos.called(
            "u2",
            "TaskUpdate",
            &json!({ "taskId": 1, "status": "deleted" }),
        );
        assert_eq!(list(gone).len(), 1);
    }

    #[test]
    fn an_entry_whose_making_failed_is_taken_back() {
        let mut todos = Todos::default();
        todos.called("c1", "TaskCreate", &json!({ "subject": "first" }));
        assert!(list(todos.finished("c1", false, "refused")).is_empty());
        assert!(todos.finished("other", true, "Task #9").is_none());
        assert!(
            todos
                .called("x", "Bash", &json!({ "command": "ls" }))
                .is_none()
        );
    }

    #[test]
    fn a_plan_given_whole_reads_its_own_status_names() {
        let mut todos = Todos::default();
        let plan = todos.replace(
            &json!([{ "step": "look", "status": "inProgress" }, { "step": "fix", "status": "pending" }]),
            "step",
        );
        assert_eq!(
            list(plan),
            [
                ("look".to_string(), TodoStatus::Running),
                ("fix".to_string(), TodoStatus::Pending)
            ]
        );
        assert!(todos.replace(&json!("not a list"), "step").is_none());
    }
}

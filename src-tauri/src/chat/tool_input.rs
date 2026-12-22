//! What a tool call's input says, for a step's line and a card: one line, the edit it makes, and
//! the longer text a step unfolds to. The tool names are the Claude CLI's; Codex maps its items to
//! the same names (`codex/items.rs`).
use super::event::Edit;
use serde_json::Value;

pub const MAX_SUMMARY: usize = 200;
/// A tool's output or an edit's text in the chat; the full text stays in the agent's own record.
pub const MAX_OUTPUT: usize = 8000;
/// A plan the agent asks to carry out, or the whole of a long command.
const MAX_BODY: usize = 16_000;
/// Between the places one call edits. The same line on both sides, so a line diff keeps it.
pub const EDIT_GAP: &str = "⋯";

pub fn cut(text: &str, limit: usize) -> String {
    let mut kept: String = text.chars().take(limit).collect();
    if kept.len() < text.len() {
        kept.push('…');
    }
    kept
}

/// The first line of `text`, ending in `…` when anything was left out: a later line or the end of
/// a long one. An approval remembered for the chat never covers a summary that ends in `…`.
pub fn first_line(text: &str, limit: usize) -> String {
    let line = text.lines().next().unwrap_or_default();
    let mut kept = cut(line, limit);
    if line.len() < text.trim_end().len() && !kept.ends_with('…') {
        kept.push('…');
    }
    kept
}

/// One line that says what a tool call is about: its command, file, pattern or address.
pub fn summary(name: &str, input: &Value) -> String {
    let field = |key: &str| input.get(key).and_then(Value::as_str);
    let chosen = match name {
        "Bash" => field("command"),
        "Read" | "Write" | "Edit" | "MultiEdit" => field("file_path"),
        "NotebookEdit" => field("notebook_path"),
        "Grep" | "Glob" => field("pattern"),
        "WebFetch" => field("url"),
        "WebSearch" => field("query"),
        "Agent" | "Task" => field("description"),
        "TaskCreate" => field("subject"),
        "Skill" => field("skill"),
        _ => None,
    }
    .or_else(|| input.as_object()?.values().find_map(Value::as_str))
    .unwrap_or_default();
    first_line(chosen, MAX_SUMMARY)
}

/// The edit a call makes, as the text it replaces and the new text. A call that edits several
/// places gives them one after another with `EDIT_GAP` between.
pub fn edit_of(name: &str, input: &Value) -> Option<Edit> {
    let field = |key: &str| input.get(key).and_then(Value::as_str);
    let (path, before, after) = match name {
        "Edit" => (
            field("file_path")?,
            field("old_string")?.to_string(),
            field("new_string")?.to_string(),
        ),
        "Write" => (field("file_path")?, String::new(), field("content")?.into()),
        "NotebookEdit" => (
            field("notebook_path")?,
            String::new(),
            field("new_source")?.into(),
        ),
        "MultiEdit" => {
            let edits = input["edits"].as_array()?;
            let side = |key: &str| {
                edits
                    .iter()
                    .filter_map(|edit| edit[key].as_str())
                    .collect::<Vec<_>>()
                    .join(&format!("\n{EDIT_GAP}\n"))
            };
            (field("file_path")?, side("old_string"), side("new_string"))
        }
        _ => return None,
    };
    Some(Edit {
        path: path.to_string(),
        before: cut(&before, MAX_OUTPUT),
        after: cut(&after, MAX_OUTPUT),
    })
}

/// What a step unfolds to besides its output: the plan the agent wants to carry out, what a
/// subagent was asked, or a command whose one line left something out. Empty for the rest.
pub fn body_of(name: &str, input: &Value) -> String {
    let field = |key: &str| input.get(key).and_then(Value::as_str).unwrap_or_default();
    let text = match name {
        "ExitPlanMode" => field("plan"),
        "Agent" | "Task" => field("prompt"),
        "Bash" if summary(name, input).ends_with('…') => field("command"),
        _ => "",
    };
    cut(text, MAX_BODY)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_summary_is_one_line_and_says_when_it_left_something_out() {
        let bash = |command: &str| summary("Bash", &json!({ "command": command }));
        assert_eq!(bash("ls -la"), "ls -la");
        assert_eq!(bash("ls\nrm -rf x"), "ls…");
        assert_eq!(bash(&"a".repeat(300)).chars().count(), MAX_SUMMARY + 1);
        assert_eq!(
            summary("Read", &json!({ "file_path": "/a/b.rs", "limit": 5 })),
            "/a/b.rs"
        );
        assert_eq!(summary("Other", &json!({ "n": 1, "what": "this" })), "this");
        assert_eq!(summary("Other", &json!({})), "");
    }

    #[test]
    fn edits_are_read_from_each_editing_tool() {
        let edit = edit_of(
            "Edit",
            &json!({ "file_path": "/a", "old_string": "x", "new_string": "y" }),
        )
        .unwrap();
        assert_eq!((edit.before.as_str(), edit.after.as_str()), ("x", "y"));
        let write = edit_of("Write", &json!({ "file_path": "/a", "content": "new" })).unwrap();
        assert_eq!((write.before.as_str(), write.after.as_str()), ("", "new"));
        let notebook = edit_of(
            "NotebookEdit",
            &json!({ "notebook_path": "/n.ipynb", "new_source": "print(1)" }),
        )
        .unwrap();
        assert_eq!(notebook.path, "/n.ipynb");
        assert_eq!(notebook.after, "print(1)");
        assert!(edit_of("Bash", &json!({ "command": "ls" })).is_none());
        assert!(edit_of("Edit", &json!({ "file_path": "/a" })).is_none());
    }

    #[test]
    fn several_edits_of_one_call_keep_a_gap_line_on_both_sides() {
        let edit = edit_of(
            "MultiEdit",
            &json!({ "file_path": "/a", "edits": [
                { "old_string": "one", "new_string": "1" },
                { "old_string": "two", "new_string": "2" },
            ]}),
        )
        .unwrap();
        assert_eq!(edit.before, "one\n⋯\ntwo");
        assert_eq!(edit.after, "1\n⋯\n2");
    }

    #[test]
    fn a_step_unfolds_to_a_plan_a_prompt_or_the_rest_of_a_command() {
        assert_eq!(
            body_of("ExitPlanMode", &json!({ "plan": "# Plan\n1. do" })),
            "# Plan\n1. do"
        );
        assert_eq!(
            body_of("Agent", &json!({ "description": "d", "prompt": "find it" })),
            "find it"
        );
        assert_eq!(body_of("Bash", &json!({ "command": "ls" })), "");
        assert_eq!(body_of("Bash", &json!({ "command": "a\nb" })), "a\nb");
        assert_eq!(body_of("Read", &json!({ "file_path": "/a" })), "");
    }
}

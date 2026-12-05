//! Made-up transcripts in the shape Claude Code and Codex write them: records and field names only.
use super::*;
use serde_json::json;
use std::path::Path;

const ID: &str = "e0bf025d-00d3-4f96-8a16-93c3711e7841";
const CODEX_ID: &str = "01a236fc-94ec-7d33-ad2d-4bdc306d6502";
const HASH: &str = "0123456789abcdef0123456789abcdef01234567";
/// What a tool wrote. It must never come out of the collector.
const BODY: &str = "SECRET BODY TEXT";

fn tool(name: &str, input: Value) -> String {
    let line = json!({"type": "assistant", "timestamp": "2026-12-03T12:00:00.000Z",
        "message": {"content": [{"type": "tool_use", "id": "t1", "name": name, "input": input}]}});
    format!("{line}\n")
}

fn edit(path: &str) -> String {
    tool(
        "Edit",
        json!({"file_path": path, "old_string": BODY, "new_string": BODY}),
    )
}

fn collect(text: &str) -> SessionChanges {
    let mut collector = EditCollector::default();
    collector.feed(text.as_bytes(), true);
    collector.finish()
}

fn files(changes: SessionChanges) -> (Vec<String>, bool) {
    match changes {
        SessionChanges::Files { paths, partial } => (paths, partial),
        other => panic!("not files: {other:?}"),
    }
}

#[test]
fn keeps_the_paths_of_editing_tools_only() {
    let text = [
        edit("/w/a.rs"),
        tool("Write", json!({"file_path": "/w/new.rs", "content": BODY})),
        tool(
            "MultiEdit",
            json!({"file_path": "/w/m.rs", "edits": [{"old_string": BODY}]}),
        ),
        tool(
            "NotebookEdit",
            json!({"notebook_path": "/w/n.ipynb", "new_source": BODY}),
        ),
        // Tools that read or run, and tools this reader does not know, are passed over.
        tool("Read", json!({"file_path": "/w/read.rs"})),
        tool("Bash", json!({"command": "rm /w/x.rs"})),
        tool("mcp__ide__write", json!({"file_path": "/w/mcp.rs"})),
        // Once each, in the order first seen.
        edit("/w/a.rs"),
        // A user's words that look like a call, a line cut short, and a path no tool means.
        format!(
            "{}\n",
            json!({"type": "user", "message": {"content": "\"tool_use\" Edit /w/u.rs"}})
        ),
        "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"tool_use\"".into(),
        edit("bad\npath"),
    ]
    .concat();
    let changes = collect(&text);
    assert!(!format!("{changes:?}").contains(BODY), "no tool input kept");
    assert_eq!(
        files(changes),
        (
            vec![
                "/w/a.rs".to_string(),
                "/w/new.rs".into(),
                "/w/m.rs".into(),
                "/w/n.ipynb".into()
            ],
            false
        )
    );
}

#[test]
fn stops_at_the_limit_and_says_so() {
    let text: String = (0..EDITED_MAX + 20)
        .map(|n| edit(&format!("/w/{n}.rs")))
        .collect();
    let (paths, partial) = files(collect(&text));
    assert_eq!(paths.len(), EDITED_MAX);
    assert_eq!(paths[0], "/w/0.rs");
    assert!(partial);
}

#[test]
fn a_read_from_the_middle_drops_its_first_piece() {
    let text = format!("{}{}", edit("/w/a.rs"), edit("/w/b.rs"));
    let mut collector = EditCollector::default();
    collector.feed(&text.as_bytes()[5..], false);
    assert_eq!(files(collector.finish()).0, vec!["/w/b.rs".to_string()]);
}

#[test]
fn commits_are_forty_hex_digits() {
    assert!(valid_commit(HASH));
    assert!(!valid_commit(&HASH[..39]));
    assert!(!valid_commit(&format!("{HASH}0")));
    assert!(!valid_commit(&HASH.replace('a', "g")));
    assert!(!valid_commit(&"a".repeat(64)));
    assert!(!valid_commit("HEAD"));
}

fn rollout(hash: &str) -> String {
    let meta = json!({"timestamp": "2026-12-03T12:00:00.000Z", "type": "session_meta",
        "payload": {"id": CODEX_ID, "cwd": "/w", "git": {"commit_hash": hash, "branch": "main"}}});
    let turn = json!({"timestamp": "2026-12-03T12:00:01.000Z", "type": "turn_context",
        "payload": {"cwd": "/w"}});
    format!("{meta}\n{turn}\n")
}

#[test]
fn a_codex_rollout_names_its_start_commit() {
    assert_eq!(
        rollout_commit(rollout(HASH).as_bytes()).as_deref(),
        Some(HASH)
    );
    assert_eq!(
        rollout_commit(rollout(&HASH.to_uppercase()).as_bytes()).as_deref(),
        Some(HASH)
    );
    assert_eq!(rollout_commit(rollout("--orphan").as_bytes()), None);
    assert_eq!(rollout_commit(b"{\"type\":\"other\"}\n{}\n"), None);
}

struct Temp(PathBuf);
impl Temp {
    fn new(name: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("am-changes-{name}-{} it's", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Temp(dir)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

/// A session with its transcript, a subagent's, and another session's.
fn machine(root: &Path) -> (PathBuf, PathBuf) {
    let claude = root.join(".claude");
    let codex = root.join(".codex");
    let project = claude.join("projects").join("-w");
    write(
        &project.join(format!("{ID}.jsonl")),
        &[edit("/w/old.rs"), edit("/w/a.rs")].concat(),
    );
    write(
        &project.join(ID).join("subagents").join("agent-a1.jsonl"),
        &edit("/w/sub.rs"),
    );
    write(
        &project.join("11111111-2222-3333-4444-555555555555.jsonl"),
        &edit("/w/other.rs"),
    );
    write(
        &codex
            .join("sessions/2026/12/03")
            .join(format!("rollout-2026-12-03T12-00-00-{CODEX_ID}.jsonl")),
        &rollout(HASH),
    );
    (claude, codex)
}

#[test]
fn reads_this_pcs_files_in_place() {
    let temp = Temp::new("local");
    let (claude, codex) = machine(&temp.0);
    let all = local_changes(&claude, &codex, Program::Claude, ID, 1 << 20).unwrap();
    assert_eq!(
        files(all),
        (
            vec!["/w/old.rs".into(), "/w/a.rs".into(), "/w/sub.rs".into()],
            false
        )
    );
    // Only the newest edit fits: the older one and the subagent's are not read.
    let room = edit("/w/a.rs").len() as u64 + 1;
    let cut = local_changes(&claude, &codex, Program::Claude, ID, room).unwrap();
    assert_eq!(files(cut), (vec!["/w/a.rs".into()], true));
    assert_eq!(
        local_changes(&claude, &codex, Program::Codex, CODEX_ID, 0),
        Some(SessionChanges::Commit {
            hash: Some(HASH.into())
        })
    );
    let unknown = "99999999-2222-3333-4444-555555555555";
    assert_eq!(
        local_changes(&claude, &codex, Program::Claude, unknown, 1 << 20),
        None
    );
    assert_eq!(
        local_changes(&claude, &codex, Program::Claude, "../x", 1 << 20),
        None
    );
}

#[test]
fn reads_what_the_script_printed() {
    let nonce = "nonce1234";
    let end = format!("\n@@{nonce}\n");
    let whole = edit("/w/a.rs");
    let output = format!(
        "login banner\n@@T 1000\n{whole}{end}@@T 1000\n{}{end}",
        edit("/w/b.rs")
    );
    assert_eq!(
        files(
            parse_changes(output.as_bytes(), nonce, Program::Claude)
                .unwrap()
                .unwrap()
        ),
        (vec!["/w/a.rs".into(), "/w/b.rs".into()], false)
    );
    // More than the room: older lines were cut, and the first piece is part of one.
    let two = format!("{}{}", edit("/w/a.rs"), edit("/w/b.rs"));
    let room = two.len() - 10;
    let output = format!("@@T {room}\n{}{end}@@P\n{end}", &two[9..]);
    assert_eq!(
        files(
            parse_changes(output.as_bytes(), nonce, Program::Claude)
                .unwrap()
                .unwrap()
        ),
        (vec!["/w/b.rs".into()], true)
    );
    assert_eq!(parse_changes(b"", nonce, Program::Claude), Ok(None));
    let output = format!("@@G\n{}{end}", rollout(HASH));
    assert_eq!(
        parse_changes(output.as_bytes(), nonce, Program::Codex),
        Ok(Some(SessionChanges::Commit {
            hash: Some(HASH.into())
        }))
    );
}

#[test]
fn the_script_takes_session_ids_only() {
    assert!(changes_script("nonce1234", Program::Claude, ID, 10).is_some());
    assert!(changes_script("nonce1234", Program::Claude, "x'; rm -rf ~", 10).is_none());
    assert!(changes_script("short", Program::Claude, ID, 10).is_none());
}

#[test]
fn the_scripts_run_under_sh() {
    use std::process::Command;
    let shells: Vec<&str> = if cfg!(unix) {
        ["/bin/sh", "/bin/dash", "/usr/bin/dash"]
            .into_iter()
            .filter(|s| Path::new(s).is_file())
            .collect()
    } else {
        vec!["sh"]
    };
    let shells: Vec<&str> = shells
        .into_iter()
        .filter(|s| Command::new(s).arg("-c").arg("exit 0").output().is_ok())
        .collect();
    if shells.is_empty() {
        eprintln!("no sh: skipped");
        return;
    }
    let temp = Temp::new("sh");
    let (claude, codex) = machine(&temp.0);
    // Forward slashes, which Git's `sh` on Windows takes as well.
    let slash = |p: &Path| p.to_str().unwrap().replace('\\', "/");
    let run = |shell: &str, program: Program, budget: u64| {
        let id = match program {
            Program::Claude => ID,
            Program::Codex => CODEX_ID,
        };
        let script = changes_script("nonce1234", program, id, budget).unwrap();
        let output = Command::new(shell)
            .arg("-c")
            .arg(&script)
            .env("CLAUDE_CONFIG_DIR", slash(&claude))
            .env("CODEX_HOME", slash(&codex))
            .output()
            .unwrap();
        parse_changes(&output.stdout, "nonce1234", program).unwrap()
    };
    for shell in shells {
        assert_eq!(
            files(run(shell, Program::Claude, 1 << 20).unwrap()),
            (
                vec!["/w/old.rs".into(), "/w/a.rs".into(), "/w/sub.rs".into()],
                false
            ),
            "{shell}"
        );
        let room = edit("/w/a.rs").len() as u64 + 1;
        assert_eq!(
            files(run(shell, Program::Claude, room).unwrap()),
            (vec!["/w/a.rs".into()], true),
            "{shell}"
        );
        assert_eq!(
            run(shell, Program::Codex, 0),
            Some(SessionChanges::Commit {
                hash: Some(HASH.into())
            }),
            "{shell}"
        );
    }
}

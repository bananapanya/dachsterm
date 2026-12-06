//! Made-up rollouts in the shape Codex writes them (CLI 0.155 to 0.173): records and field names
//! only, no real conversation.
use super::*;
use crate::discovery::{Chunk, FileStat, FoundCodex};
use crate::ended::{HEAD_MAX, Program};
use crate::monitor::Limits;
use crate::view::State;
use serde_json::json;

const ID: &str = "01a236fc-94ec-7d33-ad2d-4bdc306d6502";
const T0: &str = "2026-12-03T12:00:00.000Z";
const T0_MS: i64 = 1_796_299_200_000;

fn line(value: Value) -> String {
    format!("{value}\n")
}

fn meta() -> String {
    line(json!({"timestamp": T0, "type": "session_meta", "payload": {
        "id": ID, "timestamp": T0, "cwd": "/work/app", "originator": "codex_cli_rs",
        "cli_version": "0.155.1", "source": "cli", "base_instructions": {"text": "INSTRUCTIONS"},
        "git": {"commit_hash": "0123456789abcdef0123456789abcdef01234567", "branch": "feat/x",
            "repository_url": "https://example.invalid/r.git"}}}))
}

fn at(seconds: u32) -> String {
    format!("2026-12-03T12:{:02}:{:02}.000Z", seconds / 60, seconds % 60)
}

fn turn_context(seconds: u32) -> String {
    line(
        json!({"timestamp": at(seconds), "type": "turn_context", "payload": {
        "cwd": "/work/app", "model": "gpt-6.2-astra", "effort": "high",
        "approval_policy": "on-request", "sandbox_policy": {"type": "workspace-write"}}}),
    )
}

fn event(seconds: u32, payload: Value) -> String {
    line(json!({"timestamp": at(seconds), "type": "event_msg", "payload": payload}))
}

fn item(seconds: u32, payload: Value) -> String {
    line(json!({"timestamp": at(seconds), "type": "response_item", "payload": payload}))
}

fn token_count(seconds: u32, last: u64, limits: Value) -> String {
    event(
        seconds,
        json!({"type": "token_count", "info": {
            "total_token_usage": {"input_tokens": 50_000, "cached_input_tokens": 30_000,
                "cache_write_input_tokens": 5_000, "output_tokens": 2_000,
                "reasoning_output_tokens": 500, "total_tokens": 52_000},
            "last_token_usage": {"input_tokens": last - 100, "cached_input_tokens": 0,
                "output_tokens": 100, "reasoning_output_tokens": 0, "total_tokens": last},
            "model_context_window": 258_400},
          "rate_limits": limits}),
    )
}

fn stats(text: &str) -> CodexStats {
    let mut stats = CodexStats::default();
    for line in text.lines() {
        stats.record(line.as_bytes());
    }
    stats
}

#[test]
fn reads_a_turn_its_tools_and_its_usage() {
    let text = [
        meta(),
        turn_context(1),
        event(1, json!({"type": "task_started", "turn_id": "t1", "model_context_window": 258_400})),
        item(2, json!({"type": "message", "role": "user", "content": [
            {"type": "input_text", "text": "<environment_context>cwd</environment_context>"},
            {"type": "input_text", "text": "fix the login form\nwith details"}]})),
        event(2, json!({"type": "user_message", "message": "fix the login form\nwith details"})),
        item(3, json!({"type": "function_call", "name": "exec_command", "call_id": "c1",
            "arguments": "{\"cmd\":\"cargo test --workspace\",\"workdir\":\"/work/app\"}"})),
        item(4, json!({"type": "function_call_output", "call_id": "c1", "output": "OUTPUT"})),
        item(5, json!({"type": "custom_tool_call", "name": "apply_patch", "call_id": "c2",
            "input": "*** Begin Patch\n*** Update File: src/login.rs\n@@\n-a\n+b\n*** End Patch"})),
        line(json!({"timestamp": at(5), "type": "world_state", "payload": {"x": 1}})),
        line(json!({"timestamp": at(5), "type": "token_usage_record", "payload": {}})),
        token_count(
            6,
            64_600,
            json!({"primary": {"used_percent": 12.5, "window_minutes": 300, "resets_at": 1_796_310_000},
                "secondary": null, "plan_type": "pro"}),
        ),
    ]
    .concat();
    let stats = stats(&text);
    assert_eq!(stats.meta.id.as_deref(), Some(ID));
    assert_eq!(stats.meta.version.as_deref(), Some("0.155.1"));
    assert_eq!(stats.meta.started_at, Some(T0_MS));
    assert_eq!(stats.cwd.as_deref(), Some("/work/app"));
    assert_eq!(stats.base.git_branch.as_deref(), Some("feat/x"));
    assert_eq!(stats.base.model.as_deref(), Some("gpt-6.2-astra"));
    assert_eq!(stats.base.effort.as_deref(), Some("high"));
    assert!(stats.turn_open);
    assert_eq!(stats.base.tools, 2);
    assert_eq!(
        stats.base.activity,
        Some(Activity::Tool {
            name: "apply_patch".into(),
            target: Some("src/login.rs".into())
        })
    );
    // The request is told once though both records carry it, and only its first line.
    let prompts: Vec<_> = stats
        .base
        .events
        .iter()
        .filter(|e| e.kind == EventKind::Prompt)
        .collect();
    assert_eq!(prompts.len(), 1);
    assert_eq!(
        stats.base.last_prompt.as_deref(),
        Some("fix the login form…")
    );
    let tool = stats.base.events.iter().find(|e| e.kind == EventKind::Tool);
    assert_eq!(
        tool.and_then(|e| e.text.as_deref()),
        Some("cargo test --workspace")
    );
    assert_eq!(stats.context_window, Some(258_400));
    assert_eq!(stats.base.context_used, 64_600);
    assert_eq!(stats.base.tokens.input, 15_000);
    assert_eq!(stats.base.tokens.cache_read, 30_000);
    assert_eq!(stats.base.tokens.cache_creation, 5_000);
    assert_eq!(stats.base.tokens.output, 2_000);
    let limits = stats.limits.unwrap();
    assert_eq!(
        limits.primary,
        Some(CodexWindow {
            used_percentage: 12.5,
            window_minutes: Some(300),
            resets_at: Some(1_796_310_000_000)
        })
    );
    assert_eq!(limits.secondary, None);

    let done = stats_after(
        &text,
        &event(9, json!({"type": "task_complete", "turn_id": "t1"})),
    );
    assert!(!done.turn_open);
    assert_eq!(done.base.activity, None);
}

fn stats_after(text: &str, more: &str) -> CodexStats {
    stats(&format!("{text}{more}"))
}

#[test]
fn passes_over_records_it_does_not_know_and_empty_limits() {
    let text = [
        meta(),
        "not json at all\n".into(),
        line(json!({"type": "event_msg"})),
        line(json!({"timestamp": at(1), "type": "future_record", "payload": {"type": "x"}})),
        event(1, json!({"type": "future_event", "data": [1, 2]})),
        event(
            2,
            json!({"type": "token_count", "info": null, "rate_limits": null}),
        ),
        event(
            3,
            json!({"type": "token_count", "info": null,
            "rate_limits": {"primary": null, "secondary": null}}),
        ),
    ]
    .concat();
    let stats = stats(&text);
    assert_eq!(stats.limits, None);
    assert_eq!(stats.base.context_used, 0);
    assert_eq!(stats.base.tools, 0);
    assert!(!stats.foreign);
}

#[test]
fn tolerates_the_fields_other_versions_write() {
    let text = [
        meta(),
        // Newer: model and effort in the collaboration mode, settings applied on resume.
        line(json!({"timestamp": at(1), "type": "turn_context", "payload": {"cwd": "/work/app",
            "collaboration_mode": {"settings": {"model": "gpt-6-astra", "reasoning_effort": "xhigh"}}}})),
        event(2, json!({"type": "thread_settings_applied", "thread_settings": {
            "model": "gpt-6.2-sol", "cwd": "/work/other"}})),
        // Older: a local shell call and a reset counted from the record.
        item(3, json!({"type": "local_shell_call", "action": {"type": "exec",
            "command": ["bash", "-lc", "ls -la"]}})),
        event(4, json!({"type": "token_count", "info": {"last_token_usage":
            {"input_tokens": 900, "output_tokens": 100}},
            "rate_limits": {"primary": {"used_percent": 140.0, "resets_in_seconds": 60},
                "secondary": {"used_percent": 3.0, "window_minutes": 10080}}})),
        line(json!({"timestamp": at(5), "type": "compacted", "payload": {"message": "SUMMARY"}})),
        event(6, json!({"type": "turn_aborted", "reason": "interrupted"})),
    ]
    .concat();
    let stats = stats(&text);
    assert_eq!(stats.base.model.as_deref(), Some("gpt-6.2-sol"));
    assert_eq!(stats.base.effort.as_deref(), Some("xhigh"));
    assert_eq!(stats.cwd.as_deref(), Some("/work/other"));
    assert_eq!(
        stats
            .base
            .events
            .iter()
            .find(|e| e.kind == EventKind::Tool)
            .and_then(|e| e.text.as_deref()),
        Some("ls -la")
    );
    assert_eq!(stats.base.context_used, 1000);
    assert_eq!(stats.context_window, None);
    let limits = stats.limits.unwrap();
    let primary = limits.primary.unwrap();
    assert_eq!(primary.used_percentage, 100.0);
    assert_eq!(primary.resets_at, Some(T0_MS + 4_000 + 60_000));
    assert_eq!(limits.secondary.unwrap().window_minutes, Some(10080));
    assert_eq!(stats.base.compactions, 1);
    assert!(!stats.turn_open);
}

#[test]
fn a_file_that_is_not_a_rollout_is_told_apart() {
    let mut stats = CodexStats::default();
    for _ in 0..40 {
        stats.record(br#"{"type":"user","message":{}}"#);
    }
    assert!(stats.foreign);
    assert_eq!(parse_head(b"{\"type\":\"user\"}\n"), None);
    assert_eq!(parse_head(b"garbage\n"), None);
    // A first line not yet complete says nothing either way.
    assert_eq!(
        parse_head(b"{\"type\":\"session_meta\""),
        Some((Meta::default(), None))
    );
}

#[test]
fn the_head_gives_the_folder_and_the_first_request() {
    let text = [
        meta(),
        item(
            1,
            json!({"type": "message", "role": "developer", "content": [
            {"type": "input_text", "text": "DEVELOPER"}]}),
        ),
        item(
            2,
            json!({"type": "message", "role": "user", "content": [
            {"type": "input_text", "text": "# AGENTS.md instructions for /work/app"}]}),
        ),
        item(
            3,
            json!({"type": "message", "role": "user", "content": [
            {"type": "input_text", "text": "add a dark theme"}]}),
        ),
    ]
    .concat();
    let (meta, prompt) = parse_head(text.as_bytes()).unwrap();
    assert_eq!(meta.cwd.as_deref(), Some("/work/app"));
    assert_eq!(
        meta.commit.as_deref(),
        Some("0123456789abcdef0123456789abcdef01234567")
    );
    assert_eq!(prompt.as_deref(), Some("add a dark theme"));
}

#[test]
fn names_come_from_the_last_index_line() {
    let index = format!(
        "{}{}{}{{\"id\":\"../x\",\"thread_name\":\"bad\"}}\n{{\"id\":\"{ID}\",\"thread_name\":\"second\"",
        line(json!({"id": ID, "thread_name": "first", "updated_at": T0})),
        line(json!({"id": "01a236fd-3430-7163-aac9-b3b32e886cad", "thread_name": "other"})),
        line(json!({"id": ID, "thread_name": "renamed", "updated_at": T0})),
    );
    let names = index_names(index.as_bytes());
    assert_eq!(names.len(), 2);
    assert!(names.contains(&(ID.to_owned(), "renamed".to_owned())));
}

#[test]
fn file_names_give_session_ids() {
    let path = format!("/h/.codex/sessions/2026/12/03/rollout-2026-12-03T22-40-52-{ID}.jsonl");
    assert_eq!(session_of(&path), Some(ID));
    assert_eq!(
        session_of(&format!("C:\\h\\rollout-x-{ID}.jsonl")),
        Some(ID)
    );
    assert_eq!(session_of(&format!("/h/{ID}.jsonl")), None);
    assert_eq!(session_of("/h/rollout-short.jsonl"), None);
    assert_eq!(lock_session(&format!("{ID}.lock")), Some(ID));
    assert_eq!(lock_session(".coordination.lock"), None);
}

const LIMITS: Limits = Limits {
    initial_window: 1 << 20,
    read_max: 1 << 20,
    poll_max: 4 << 20,
};

fn found(path: &str, size: usize) -> FoundCodex {
    FoundCodex {
        id: ID.into(),
        rollout: FileStat {
            path: path.into(),
            size: size as u64,
        },
        name: Some("login form".into()),
        pid: None,
    }
}

fn chunk(path: &str, text: &str, offset: usize, size: usize) -> Chunk {
    Chunk {
        path: path.into(),
        offset: offset as u64,
        size: size as u64,
        bytes: text.as_bytes()[offset..].to_vec(),
    }
}

#[test]
fn the_monitor_holds_back_a_line_being_written() {
    let path = "/h/rollout-x.jsonl";
    let start = [
        meta(),
        turn_context(1),
        event(1, json!({"type": "task_started", "turn_id": "t1"})),
    ]
    .concat();
    let complete = event(9, json!({"type": "task_complete", "turn_id": "t1"}));
    // The record ending the turn is half written.
    let half = format!("{start}{}", &complete[..complete.len() / 2]);
    let mut monitor = CodexMonitor::default();
    monitor.plan(vec![found(path, half.len())], LIMITS);
    let requests = monitor.requests(LIMITS, LIMITS.poll_max);
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].offset, 0);
    monitor.apply(&[chunk(path, &half, 0, half.len())], LIMITS);
    let views = monitor.views("local", T0_MS + 10_000);
    assert_eq!(views.len(), 1);
    let view = &views[0];
    assert_eq!(view.program, Program::Codex);
    assert_eq!(view.key, format!("local/{ID}"));
    assert_eq!(view.name, "login form");
    assert_eq!(view.state, State::Working);
    assert_eq!(view.cwd.as_deref(), Some("/work/app"));
    assert_eq!(view.version.as_deref(), Some("0.155.1"));
    assert_eq!(view.entrypoint.as_deref(), Some("codex_cli_rs"));

    let whole = format!("{start}{complete}");
    monitor.plan(vec![found(path, whole.len())], LIMITS);
    let requests = monitor.requests(LIMITS, LIMITS.poll_max);
    assert_eq!(requests[0].offset, half.len() as u64);
    monitor.apply(&[chunk(path, &whole, half.len(), whole.len())], LIMITS);
    assert_eq!(monitor.views("local", T0_MS)[0].state, State::Idle);

    // The session's process let go of its lock.
    monitor.plan(Vec::new(), LIMITS);
    assert!(monitor.views("local", T0_MS).is_empty());
}

#[test]
fn a_long_rollout_is_read_from_its_end_and_its_start() {
    let path = "/h/rollout-big.jsonl";
    let filler = item(
        1,
        json!({"type": "reasoning", "summary": [], "encrypted_content": "x".repeat(4000)}),
    );
    let mut text = meta();
    while text.len() < 3 << 20 {
        text.push_str(&filler);
    }
    text.push_str(&token_count(
        8,
        129_200,
        json!({"primary": {"used_percent": 40.0, "window_minutes": 300, "resets_at": 1_796_310_000}}),
    ));
    let mut monitor = CodexMonitor::default();
    monitor.plan(vec![found(path, text.len())], LIMITS);
    let requests = monitor.requests(LIMITS, LIMITS.poll_max);
    assert_eq!(requests.len(), 2, "{requests:?}");
    assert_eq!((requests[0].offset, requests[0].max), (0, HEAD_MAX));
    let tail = text.len() - (1 << 20);
    assert_eq!(requests[1].offset, tail as u64);
    let head = Chunk {
        bytes: text.as_bytes()[..HEAD_MAX as usize].to_vec(),
        ..chunk(path, &text, 0, text.len())
    };
    monitor.apply(&[head, chunk(path, &text, tail, text.len())], LIMITS);
    let view = &monitor.views("local", T0_MS)[0];
    assert!(view.partial);
    assert_eq!(view.cwd.as_deref(), Some("/work/app"));
    assert_eq!(view.version.as_deref(), Some("0.155.1"));
    assert_eq!(view.context.window, 258_400);
    assert!((view.context.percent - 50.0).abs() < 0.01);
    assert_eq!(
        monitor
            .last_limits()
            .unwrap()
            .primary
            .unwrap()
            .used_percentage,
        40.0
    );
    // Within a budget too small for the start, only the end is asked for.
    let mut fresh = CodexMonitor::default();
    fresh.plan(vec![found(path, text.len())], LIMITS);
    assert!(fresh.requests(LIMITS, 1000).iter().all(|r| r.offset > 0));
}

#[test]
fn an_unknown_file_is_counted_not_shown() {
    let path = "/h/rollout-other.jsonl";
    let text = "{\"type\":\"user\"}\n".repeat(3);
    let mut monitor = CodexMonitor::default();
    monitor.plan(vec![found(path, 2 << 20)], LIMITS);
    let head = Chunk {
        path: path.into(),
        offset: 0,
        size: 2 << 20,
        bytes: text.into_bytes(),
    };
    monitor.apply(&[head], LIMITS);
    assert_eq!(monitor.unreadable(), 1);
    assert!(monitor.views("local", T0_MS).is_empty());
}

#[test]
fn snapshot_shows_the_newest_codex_limits() {
    use crate::view::Snapshot;
    let old = CodexLimits {
        at: 1000,
        primary: Some(CodexWindow {
            used_percentage: 10.0,
            window_minutes: Some(300),
            resets_at: Some(10_000),
        }),
        secondary: None,
    };
    let new = CodexLimits {
        at: 2000,
        primary: Some(CodexWindow {
            used_percentage: 30.0,
            window_minutes: Some(300),
            resets_at: Some(10_000),
        }),
        secondary: Some(CodexWindow {
            used_percentage: 5.0,
            window_minutes: Some(10080),
            resets_at: Some(4000),
        }),
    };
    let snapshot = Snapshot::build(5000, Vec::new(), Vec::new(), &[]).with_codex(&[old, new]);
    let usage = snapshot.codex_usage;
    assert_eq!(usage.primary.unwrap().used_percentage, 30.0);
    // The weekly window reset before now.
    assert_eq!(usage.secondary, None);
    assert_eq!(usage.as_of, Some(2000));
    let none = Snapshot::build(20_000, Vec::new(), Vec::new(), &[]).with_codex(&[new]);
    assert_eq!(none.codex_usage, crate::view::CodexUsageView::default());
}

#[test]
fn a_held_writer_lock_is_told_from_a_free_one() {
    let dir = std::env::temp_dir().join(format!("am-codex-lock-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(format!("{ID}.lock"));
    let holder = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&path)
        .unwrap();
    assert!(!crate::fs::writer_held(&path));
    holder.try_lock().unwrap();
    assert!(crate::fs::writer_held(&path));
    // Asking did not take the lock from its holder.
    assert!(crate::fs::writer_held(&path));
    holder.unlock().unwrap();
    assert!(!crate::fs::writer_held(&path));
    assert!(!crate::fs::writer_held(&dir.join("missing.lock")));
    drop(holder);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn this_machine_lists_held_sessions_and_ended_rollouts() {
    let home = std::env::temp_dir().join(format!("am-codex-fs-{}", std::process::id()));
    let ended = "01a236fd-3430-7163-aac9-b3b32e886cad";
    let put = |rel: &str, text: &str| {
        let path = home.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    };
    put(
        &format!("sessions/2026/12/03/rollout-2026-12-03T21-00-00-{ID}.jsonl"),
        &[meta(), turn_context(1)].concat(),
    );
    let ended_meta = meta().replace(ID, ended).replace("/work/app", "/work/gone");
    put(
        &format!("sessions/2026/12/02/rollout-2026-12-02T21-00-00-{ended}.jsonl"),
        &ended_meta,
    );
    put("sessions/2026/12/02/notes.txt", "not a rollout");
    put(
        "session_index.jsonl",
        &format!(
            "{}{}",
            line(json!({"id": ID, "thread_name": "running one"})),
            line(json!({"id": ended, "thread_name": "ended one"}))
        ),
    );
    put(&format!("thread-writer-locks/{ended}.lock"), "");
    put("thread-writer-locks/.coordination.lock", "");
    let lock = home.join(format!("thread-writer-locks/{ID}.lock"));
    put(&format!("thread-writer-locks/{ID}.lock"), "");
    let holder = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&lock)
        .unwrap();
    holder.try_lock().unwrap();

    let found = crate::fs::codex_sessions(&home);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].id, ID);
    assert_eq!(found[0].name.as_deref(), Some("running one"));
    assert!(found[0].rollout.path.ends_with(".jsonl"));

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    let listed = crate::fs::codex_ended(&home, now, &[]);
    assert_eq!(listed.len(), 2);
    assert!(
        listed
            .iter()
            .all(|f| f.program == Program::Codex && f.head.is_some())
    );
    let mut reader = crate::ended::EndedReader::default();
    let views = reader.views("local", listed, &[ID], now, |_| Some(false));
    assert_eq!(views.len(), 1);
    assert_eq!(views[0].session_id, ended);
    assert_eq!(views[0].program, Program::Codex);
    assert_eq!(views[0].cwd, "/work/gone");
    assert_eq!(views[0].first_prompt.as_deref(), Some("ended one"));
    assert_eq!(views[0].git_branch.as_deref(), Some("feat/x"));
    assert_eq!(views[0].folder_exists, Some(false));
    holder.unlock().unwrap();
    drop(holder);
    let _ = std::fs::remove_dir_all(&home);
}

/// Runs a poll's script with a real `sh` against a fake Codex home: `/bin/sh` and `dash` on Unix,
/// Git for Windows' `sh` where it is on PATH. Linux reads the held lock from `/proc/locks` and
/// macOS from `lsof`; Git's `sh` has neither and no Codex process, so there the session is not
/// held. Skipped without a shell.
#[test]
fn the_scripts_list_codex_sessions_under_sh() {
    use std::process::Command;
    let shells: Vec<&str> = if cfg!(unix) {
        ["/bin/sh", "/bin/dash", "/usr/bin/dash"]
            .into_iter()
            .filter(|s| std::path::Path::new(s).is_file())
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
    let root = std::env::temp_dir().join(format!("am-codex-sh-{}", std::process::id()));
    let root = root.to_str().unwrap().replace('\\', "/");
    let home = format!("{root}/it's codex");
    let work = format!("{root}/work dir");
    std::fs::create_dir_all(&work).unwrap();
    let ended = "01a236fd-3430-7163-aac9-b3b32e886cad";
    let put = |rel: &str, text: &str| {
        let path = std::path::PathBuf::from(format!("{home}/{rel}"));
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    };
    let running = format!("sessions/2026/12/03/rollout-2026-12-03T21-00-00-{ID}.jsonl");
    put(&running, &[meta(), turn_context(1)].concat());
    put(
        &format!("sessions/2026/12/02/rollout-2026-12-02T21-00-00-{ended}.jsonl"),
        &meta().replace(ID, ended).replace("/work/app", &work),
    );
    put(
        "session_index.jsonl",
        &format!(
            "{}{}",
            line(json!({"id": ID, "thread_name": "running one"})),
            line(json!({"id": ended, "thread_name": "ended one"}))
        ),
    );
    put(&format!("thread-writer-locks/{ended}.lock"), "");
    put(&format!("thread-writer-locks/{ID}.lock"), "");
    put("thread-writer-locks/.coordination.lock", "");
    let holder = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(format!("{home}/thread-writer-locks/{ID}.lock"))
        .unwrap();
    holder.try_lock().unwrap();
    // Asked through a link, as a linked ~/.codex is: lsof names the lock by the resolved path.
    #[cfg(unix)]
    let asked = {
        let link = format!("{root}/linked codex");
        std::os::unix::fs::symlink(&home, &link).unwrap();
        link
    };
    #[cfg(not(unix))]
    let asked = home.clone();
    for shell in shells {
        let script = crate::protocol::poll_script("nonce1234", &[], Some(&[]));
        let output = Command::new(shell)
            .arg("-c")
            .arg(&script)
            .env("CODEX_HOME", &asked)
            .env("CLAUDE_CONFIG_DIR", format!("{root}/no claude"))
            .output()
            .unwrap();
        let text = String::from_utf8_lossy(&output.stderr);
        let files = crate::protocol::parse_ended(&output.stdout, "nonce1234")
            .unwrap()
            .unwrap_or_else(|| panic!("{shell}: {text}"));
        assert_eq!(files.len(), 2, "{shell}: {text}");
        assert!(files.iter().all(|f| f.program == Program::Codex));
        let gone = files.iter().find(|f| f.session() == Some(ended)).unwrap();
        assert_eq!(gone.name.as_deref(), Some("ended one"), "{shell}");
        assert_eq!(gone.folder, Some((work.clone(), true)), "{shell}");
        assert!(gone.head.as_ref().is_some_and(|h| h.starts_with(b"{")));
        let discovery = crate::protocol::parse_discovery(&output.stdout, "nonce1234").unwrap();
        if cfg!(unix) {
            assert_eq!(discovery.codex.len(), 1, "{shell}: only the held lock");
            let found = &discovery.codex[0];
            assert_eq!(found.id, ID);
            assert_eq!(found.name.as_deref(), Some("running one"));
            assert!(found.rollout.path.ends_with(&running));
            assert!(found.rollout.size > 0);
        } else {
            assert!(
                discovery.codex.is_empty(),
                "{shell}: no way to see the lock"
            );
        }
    }
    holder.unlock().unwrap();
    drop(holder);
    let _ = std::fs::remove_dir_all(&root);
}

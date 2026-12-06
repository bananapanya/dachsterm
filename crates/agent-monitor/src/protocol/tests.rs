use super::*;

const N: &str = "abc12345";

#[test]
fn quotes_any_path_for_the_shell() {
    assert_eq!(sh_quote("/a b/c"), "'/a b/c'");
    assert_eq!(sh_quote("it's"), r"'it'\''s'");
}

#[test]
fn parses_discovery_records_and_skips_login_noise() {
    let output = format!(
        "motd text\n@@S\n{{\"pid\":7,\"sessionId\":\"s-1\",\"status\":\"busy\"}}\n@@{N}\n\
         @@T s-1 120 /h/.claude/projects/p/s-1.jsonl\n\n@@{N}\n\
         @@M s-1 /h/.claude/projects/p/s-1/subagents/agent-a1.meta.json\n{{\"agentType\":\"Explore\"}}\n@@{N}\n\
         @@A s-1 30 /h/.claude/projects/p/s-1/subagents/agent-a1.jsonl\n\n@@{N}\n\
         @@S\nbroken\n@@{N}\n\
         @@L s-1\n{{\"session_id\":\"s-1\"}}\n@@{N}\n\
         @@U 1796301000 /h/.claude/agent-monitor/s-0.json\n{{}}\n@@{N}\n\
         @@U nope /h/.claude/agent-monitor/s-x.json\n{{}}\n@@{N}\n"
    );
    let discovery = parse_discovery(output.as_bytes(), N).unwrap();
    assert_eq!(discovery.unreadable, 1);
    let session = &discovery.sessions[0];
    assert_eq!(session.file.session_id, "s-1");
    assert_eq!(session.transcript.as_ref().unwrap().size, 120);
    assert_eq!(session.subagents[0].id, "a1");
    assert_eq!(
        session.subagents[0].meta.as_deref(),
        Some(&b"{\"agentType\":\"Explore\"}"[..])
    );
    assert_eq!(session.subagents[0].transcript.as_ref().unwrap().size, 30);
    assert!(session.statusline.is_some());
    assert_eq!(
        discovery.recent.len(),
        1,
        "a copy without a time is left out"
    );
    assert_eq!(discovery.recent[0].session, "s-0");
    assert_eq!(discovery.recent[0].modified, 1_796_301_000_000);
}

#[test]
fn a_body_holding_record_marks_does_not_split() {
    let output = format!("@@R 0 9 /p q\nx\n@@S\ny\n@@{N}\n");
    let chunks = parse_chunks(output.as_bytes(), N).unwrap();
    assert_eq!(chunks[0].bytes, b"x\n@@S\ny");
    assert_eq!(chunks[0].path, "/p q");
    assert!(parse_chunks(b"@@R 0 1 /p\nno end", N).is_err());
}

/// Runs the real scripts with `sh` against a fake home. Unix only: on Windows the scripts run inside
/// WSL or on a server, never in a local `sh`, whose `kill` does not know Windows process IDs.
#[cfg(unix)]
#[test]
fn scripts_run_under_sh() {
    use std::process::Command;
    let Ok(probe) = Command::new("sh").arg("-c").arg("echo ok").output() else {
        eprintln!("no sh: skipped");
        return;
    };
    assert!(probe.status.success());
    let home = std::env::temp_dir().join(format!("am-protocol-{}", std::process::id()));
    let claude = home.join(".claude");
    let pid = std::process::id();
    let sid = "11111111-2222-3333-4444-555555555555";
    write(
        &claude.join(format!("sessions/{pid}.json")),
        &format!(r#"{{"pid":{pid},"sessionId":"{sid}","status":"idle"}}"#),
    );
    write(
        &claude.join(format!("sessions/{pid}.deadbeef.key")),
        "secret",
    );
    write(
        &claude.join("sessions/999999999.json"),
        r#"{"pid":999999999,"sessionId":"dead"}"#,
    );
    write(
        &claude.join(format!("projects/my proj/{sid}.jsonl")),
        "line one\nline two\n",
    );
    write(
        &claude.join(format!(
            "projects/my proj/{sid}/subagents/agent-a9.meta.json"
        )),
        r#"{"agentType":"Explore"}"#,
    );
    write(
        &claude.join(format!("projects/my proj/{sid}/subagents/agent-a9.jsonl")),
        "x\n",
    );
    write(
        &claude.join(format!("agent-monitor/{sid}.json")),
        r#"{"rate_limits":{}}"#,
    );
    write(
        &claude.join("agent-monitor/ended-1.json"),
        r#"{"rate_limits":{}}"#,
    );

    let run = |script: String| {
        let output = Command::new("sh")
            .arg("-c")
            .arg(script)
            .env("HOME", &home)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        output.stdout
    };
    let discovery = parse_discovery(&run(discover_script(N)), N).unwrap();
    assert_eq!(discovery.sessions.len(), 1, "only the live process");
    let session = &discovery.sessions[0];
    let transcript = session.transcript.clone().unwrap();
    assert_eq!(transcript.size, 18);
    assert!(transcript.path.ends_with(&format!("my proj/{sid}.jsonl")));
    assert_eq!(session.subagents.len(), 1);
    assert!(session.subagents[0].meta.is_some());
    assert!(session.statusline.is_some());
    let mut copies: Vec<&str> = discovery
        .recent
        .iter()
        .map(|r| r.session.as_str())
        .collect();
    copies.sort_unstable();
    assert_eq!(copies, ["11111111-2222-3333-4444-555555555555", "ended-1"]);
    assert!(
        discovery
            .recent
            .iter()
            .all(|r| r.modified > 0 && !r.bytes.is_empty())
    );

    let requests = [
        ReadRequest {
            path: transcript.path.clone(),
            offset: 5,
            max: 3,
        },
        ReadRequest {
            path: transcript.path.clone(),
            offset: 18,
            max: 10,
        },
        ReadRequest {
            path: "/no/such file".into(),
            offset: 0,
            max: 10,
        },
    ];
    let chunks = parse_chunks(&run(read_script(N, &requests)), N).unwrap();
    assert_eq!(chunks[0].bytes, b"one");
    assert_eq!(chunks[0].size, 18);
    assert!(chunks[1].bytes.is_empty());
    assert_eq!(chunks[2].size, 0);

    let output = run(poll_script(N, &requests[..1], None));
    assert_eq!(parse_chunks(&output, N).unwrap()[0].bytes, b"one");
    assert_eq!(parse_discovery(&output, N).unwrap().sessions.len(), 1);
    let _ = std::fs::remove_dir_all(&home);
}

#[cfg(unix)]
fn write(path: &std::path::Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

#[test]
fn parses_the_codex_lock_holder_and_the_process_list() {
    let rollout = "/h/.codex/sessions/2026/12/06/rollout-2026-12-06T10-00-00-0198c2a4-1f3e-7a10-9d55-3c2b1a0f9e88.jsonl";
    let output = format!(
        "@@K 0198c2a4-1f3e-7a10-9d55-3c2b1a0f9e88 10 {rollout}\n\n@@{N}\n\
         @@Q 0198c2a4-1f3e-7a10-9d55-3c2b1a0f9e88 4242\n\n@@{N}\n\
         @@P 100 4096 8\n4242 (codex) S 1 4242 4242 0 0 0 0 0 0 0 30 20 0 0 20 0 1 0 500 0 64 0\n\n@@{N}\n"
    );
    let discovery = parse_discovery(output.as_bytes(), N).unwrap();
    assert_eq!(discovery.codex[0].pid, Some(4242));
    let stats = discovery.processes.expect("process record");
    assert_eq!(stats.processors, 8);
    assert_eq!(stats.processes[0].cpu, 50);
    assert_eq!(stats.processes[0].resident, 64);
}

#[test]
fn the_poll_lists_the_processes_after_the_sessions() {
    let script = poll_script(N, &[], None);
    let claude = script
        .find("G=\"$G $p\"")
        .expect("Claude Code sessions join the list");
    let listing = script.find("@@P").expect("process listing");
    assert!(listing > claude);
    assert!(
        !script.contains("exit 0"),
        "nothing ends the script before the listing"
    );
}

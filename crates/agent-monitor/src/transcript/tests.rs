use super::*;

fn feed(stats: &mut TranscriptStats, lines: &[&str]) {
    for line in lines {
        stats.record(line.as_bytes());
    }
}

const T0: &str = "2026-12-03T12:00:00.000Z";

fn assistant(id: &str, at: &str, usage: (u64, u64, u64, u64), content: &str, stop: &str) -> String {
    format!(
        r#"{{"type":"assistant","timestamp":"{at}","gitBranch":"feat/am","isSidechain":false,"message":{{"id":"{id}","model":"claude-opus-5-5","stop_reason":{stop},"usage":{{"input_tokens":{},"cache_creation_input_tokens":{},"cache_read_input_tokens":{},"output_tokens":{}}},"content":[{content}]}}}}"#,
        usage.0, usage.1, usage.2, usage.3
    )
}

#[test]
fn counts_one_answer_once_across_its_records() {
    let mut stats = TranscriptStats::default();
    let a = assistant(
        "msg_1",
        T0,
        (10, 100, 1000, 5),
        r#"{"type":"thinking","thinking":""}"#,
        "null",
    );
    let b = assistant(
        "msg_1",
        T0,
        (10, 100, 1000, 40),
        r#"{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"cargo test --locked\nsecond"}}"#,
        r#""tool_use""#,
    );
    feed(&mut stats, &[&a, &b]);
    assert_eq!(
        stats.tokens,
        Tokens {
            input: 10,
            output: 40,
            cache_read: 1000,
            cache_creation: 100
        }
    );
    assert_eq!(stats.context_used, 1110);
    assert_eq!(stats.tools, 1);
    assert_eq!(stats.model.as_deref(), Some("claude-opus-5-5"));
    assert_eq!(stats.git_branch.as_deref(), Some("feat/am"));
    assert_eq!(
        stats.activity,
        Some(Activity::Tool {
            name: "Bash".into(),
            target: Some("cargo test --locked…".into())
        })
    );
}

#[test]
fn tool_errors_prompts_and_turn_end() {
    let mut stats = TranscriptStats::default();
    let call = assistant(
        "m1",
        T0,
        (1, 0, 0, 1),
        r#"{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"src/a.ts"}}"#,
        r#""tool_use""#,
    );
    let result = format!(
        r#"{{"type":"user","timestamp":"{T0}","message":{{"role":"user","content":[{{"type":"tool_result","tool_use_id":"t1","is_error":true,"content":"no"}}]}}}}"#
    );
    let prompt = r#"{"type":"user","timestamp":"2026-12-03T12:01:00.000Z","message":{"role":"user","content":"Fix the build\nplease"}}"#;
    let meta = r#"{"type":"user","isMeta":true,"timestamp":"2026-12-03T12:01:00.000Z","message":{"role":"user","content":"<command-name>/clear</command-name>"}}"#;
    let done = assistant(
        "m2",
        "2026-12-03T12:02:00.000Z",
        (1, 0, 0, 1),
        r#"{"type":"text","text":"Done."}"#,
        r#""end_turn""#,
    );
    feed(&mut stats, &[&call, &result, prompt, meta, &done]);
    assert_eq!(stats.errors, 1);
    assert!(stats.recent_tools[0].error);
    assert_eq!(
        stats.edited.back().map(|(p, _)| p.as_str()),
        Some("src/a.ts")
    );
    assert_eq!(stats.last_prompt.as_deref(), Some("Fix the build…"));
    assert!(stats.turn_ended);
    assert_eq!(stats.activity, Some(Activity::Thinking));
    let kinds: Vec<_> = stats.events.iter().map(|e| e.kind).collect();
    assert_eq!(
        kinds,
        [EventKind::Tool, EventKind::ToolError, EventKind::Prompt]
    );
    assert_eq!(
        stats.last_activity,
        parse_timestamp("2026-12-03T12:02:00.000Z")
    );
}

#[test]
fn compaction_titles_cost_and_rate_limit() {
    let mut stats = TranscriptStats::default();
    feed(
        &mut stats,
        &[
            r#"{"type":"system","subtype":"compact_boundary","timestamp":"2026-12-03T12:00:00.000Z","compactMetadata":{"trigger":"auto","preTokens":367280,"postTokens":16819}}"#,
            r#"{"type":"ai-title","aiTitle":"Agent monitor","sessionId":"x"}"#,
            r#"{"type":"last-prompt","lastPrompt":"go on","sessionId":"x"}"#,
            r#"{"type":"cost-state","totalCostUSD":59.5}"#,
            r#"{"type":"assistant","timestamp":"2026-12-03T12:00:01.000Z","quotaLimits":{"status":"rejected","resetsAt":1796229000,"rateLimitType":"five_hour"},"message":{"id":"e","model":"<synthetic>","content":[{"type":"text","text":"limit"}]}}"#,
            "not json at all",
        ],
    );
    assert_eq!(stats.compactions, 1);
    assert_eq!(stats.context_used, 16819);
    assert_eq!(stats.title.as_deref(), Some("Agent monitor"));
    assert_eq!(stats.last_prompt.as_deref(), Some("go on"));
    assert_eq!(stats.cost_usd, Some(59.5));
    assert_eq!(stats.rate_limited_until, Some(1_796_229_000_000));
    assert_eq!(stats.model, None);
}

#[test]
fn targets_are_short_and_only_for_known_tools() {
    let input: Value = serde_json::json!({"file_path": "/a/b.rs", "command": "ls", "pattern": "x"});
    assert_eq!(tool_target("Read", &input).as_deref(), Some("/a/b.rs"));
    assert_eq!(tool_target("Grep", &input).as_deref(), Some("x"));
    assert_eq!(tool_target("TodoWrite", &input), None);
    let long = serde_json::json!({"command": "y".repeat(500)});
    assert_eq!(tool_target("Bash", &long).unwrap().chars().count(), 161);
}

#[test]
fn context_history_has_one_point_per_change_and_the_drop_of_a_compaction() {
    let mut stats = TranscriptStats::default();
    let text = r#"{"type":"text","text":"x"}"#;
    let first = assistant("a", T0, (10, 0, 1000, 5), text, "null");
    let again = assistant("a", T0, (10, 0, 1000, 40), text, "null");
    let later = assistant(
        "b",
        "2026-12-03T12:01:00.000Z",
        (10, 500, 1000, 5),
        text,
        "null",
    );
    let compact = r#"{"type":"system","subtype":"compact_boundary","timestamp":"2026-12-03T12:02:00.000Z","compactMetadata":{"postTokens":300}}"#;
    feed(&mut stats, &[&first, &again, &later, compact]);
    let t0 = parse_timestamp(T0).unwrap();
    assert_eq!(
        Vec::from(stats.context_history.clone()),
        vec![(t0, 1010), (t0 + 60_000, 1510), (t0 + 120_000, 300)]
    );
}

#[test]
fn a_long_context_history_thins_out_but_keeps_its_ends() {
    let mut stats = TranscriptStats::default();
    for i in 0..=CONTEXT_HISTORY as u64 {
        stats.context_used = 1000 + i;
        stats.note_context(1 + i as i64);
    }
    let history = &stats.context_history;
    assert!(history.len() <= CONTEXT_HISTORY / 2 + 1);
    assert_eq!(
        history.back(),
        Some(&(1 + CONTEXT_HISTORY as i64, 1000 + CONTEXT_HISTORY as u64))
    );
    assert_eq!(history.front(), Some(&(2, 1001)));
}

#[test]
fn effort_is_the_turn_s_own_when_set_and_the_first_activity_is_kept() {
    let mut stats = TranscriptStats::default();
    let text = r#"{"type":"text","text":"x"}"#;
    let plain = assistant("a", T0, (1, 0, 0, 1), text, "null").replacen(
        r#"{"type":"assistant","#,
        r#"{"type":"assistant","effort":"high","#,
        1,
    );
    let turn = assistant("b", "2026-12-03T12:05:00.000Z", (1, 0, 0, 1), text, "null").replacen(
        r#"{"type":"assistant","#,
        r#"{"type":"assistant","effort":"high","perTurnEffort":"max","#,
        1,
    );
    feed(&mut stats, &[&plain]);
    assert_eq!(stats.effort.as_deref(), Some("high"));
    feed(&mut stats, &[&turn]);
    assert_eq!(stats.effort.as_deref(), Some("max"));
    assert_eq!(stats.first_activity, parse_timestamp(T0));
}

#[test]
fn a_subagent_s_own_transcript_counts_its_side_chain_context() {
    let sidechain = assistant(
        "a",
        T0,
        (10, 0, 1000, 5),
        r#"{"type":"text","text":"x"}"#,
        "null",
    )
    .replace(r#""isSidechain":false"#, r#""isSidechain":true"#);
    let mut session = TranscriptStats::default();
    feed(&mut session, &[&sidechain]);
    assert_eq!(session.context_used, 0);
    let mut subagent = TranscriptStats {
        subagent: true,
        ..TranscriptStats::default()
    };
    feed(&mut subagent, &[&sidechain]);
    assert_eq!(subagent.context_used, 1010);
}

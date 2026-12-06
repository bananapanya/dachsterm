use super::*;
use crate::discovery::{FileStat, FoundSession, FoundSubagent};

const NOW: i64 = 1_796_301_296_789;

fn session(status: &str, size: u64) -> Discovery {
    let file = crate::session_file::parse(
        format!(r#"{{"pid":7,"sessionId":"s-1","cwd":"/work/proj","status":"{status}","waitingFor":"Bash"}}"#).as_bytes(),
    )
    .unwrap();
    Discovery {
        sessions: vec![FoundSession {
            file,
            transcript: Some(FileStat {
                path: "/t/s-1.jsonl".into(),
                size,
            }),
            subagents: Vec::new(),
            statusline: None,
        }],
        unreadable: 0,
        recent: Vec::new(),
        codex: Vec::new(),
        processes: None,
    }
}

fn copy(session: &str, modified: i64, five: Option<(f64, i64)>) -> RecentStatusline {
    let limits = five.map_or(String::new(), |(used, reset)| {
        format!(r#""rate_limits":{{"five_hour":{{"used_percentage":{used},"resets_at":{reset}}}}}"#)
    });
    RecentStatusline {
        session: session.into(),
        modified,
        bytes: format!("{{{limits}}}").into_bytes(),
    }
}

fn chunk(offset: u64, size: u64, text: &str) -> Chunk {
    Chunk {
        path: "/t/s-1.jsonl".into(),
        offset,
        size,
        bytes: text.as_bytes().to_vec(),
    }
}

fn assistant(id: &str, input: u64) -> String {
    format!(
        "{{\"type\":\"assistant\",\"timestamp\":\"2026-12-03T12:34:50.000Z\",\"message\":{{\"id\":\"{id}\",\"model\":\"m\",\"content\":[],\"usage\":{{\"input_tokens\":{input},\"output_tokens\":5,\"cache_read_input_tokens\":0,\"cache_creation_input_tokens\":0}}}}}}\n"
    )
}

#[test]
fn reads_from_the_end_window_then_follows_appends() {
    let limits = Limits {
        initial_window: 100,
        read_max: 1000,
        poll_max: 5000,
    };
    let mut monitor = MachineMonitor::default();
    let first = monitor.plan(session("busy", 1000), limits, NOW);
    assert_eq!(
        first,
        vec![ReadRequest {
            path: "/t/s-1.jsonl".into(),
            offset: 900,
            max: 100
        }]
    );

    // The window starts mid-line: that piece is skipped, the next whole line counts.
    let line = assistant("a", 40);
    let body = format!("tail of a line\n{line}");
    let body = &body[body.len() - 100..];
    monitor.apply(&[chunk(900, 1000, body)], limits);
    let view = &monitor.views("local", NOW)[0];
    assert!(view.partial);
    assert_eq!(view.state, State::Working);
    assert_eq!(view.name, "proj");
    assert_eq!(view.key, "local/s-1");

    let more = assistant("b", 60);
    let size = 1000 + more.len() as u64;
    let next = monitor.plan(session("busy", size), limits, NOW);
    assert_eq!(next[0].offset, 1000);
    monitor.apply(&[chunk(1000, size, &more)], limits);
    assert_eq!(monitor.views("local", NOW)[0].context.used, 60);
}

#[test]
fn a_shrunk_file_is_read_again_from_its_start() {
    let limits = Limits {
        initial_window: 1 << 20,
        read_max: 1 << 20,
        poll_max: 1 << 20,
    };
    let mut monitor = MachineMonitor::default();
    let line = assistant("a", 40);
    monitor.plan(session("idle", line.len() as u64), limits, NOW);
    monitor.apply(&[chunk(0, line.len() as u64, &line)], limits);
    let requests = monitor.plan(session("idle", 10), limits, NOW);
    assert_eq!(requests[0].offset, 0);
}

#[test]
fn waiting_turns_into_an_event_and_a_long_wait_warning() {
    let limits = Limits::LOCAL;
    let mut monitor = MachineMonitor::default();
    monitor.plan(session("busy", 0), limits, NOW);
    monitor.plan(session("waiting", 0), limits, NOW);
    let view = &monitor.views("local", NOW)[0];
    assert_eq!(view.state, State::Waiting);
    assert_eq!(view.waiting_for.as_deref(), Some("Bash"));
    assert!(view.events.iter().any(|e| e.kind == EventKind::Waiting));
    let later = &monitor.views("local", NOW + 90_000)[0];
    assert!(later.warnings.contains(&Warning::LongWait { seconds: 90 }));
}

#[test]
fn subagents_announce_start_and_end_after_the_first_poll() {
    let limits = Limits::LOCAL;
    let mut monitor = MachineMonitor::default();
    let with_agent = |finished: bool| {
        let mut discovery = session("busy", 0);
        discovery.sessions[0].subagents.push(FoundSubagent {
            id: "a1".into(),
            meta: Some(
                format!(
                    r#"{{"agentType":"Explore","description":"find it","finished":{finished}}}"#
                )
                .into_bytes(),
            ),
            transcript: Some(FileStat {
                path: "/t/a1.jsonl".into(),
                size: 0,
            }),
        });
        discovery
    };
    monitor.plan(session("busy", 0), limits, NOW);
    monitor.plan(with_agent(false), limits, NOW);
    monitor.plan(with_agent(true), limits, NOW);
    let view = &monitor.views("local", NOW)[0];
    let kinds: Vec<_> = view.events.iter().map(|e| e.kind).collect();
    assert_eq!(
        kinds,
        vec![EventKind::SubagentStart, EventKind::SubagentEnd]
    );
    assert!(view.subagents[0].finished);
    assert_eq!(view.subagents[0].agent_type.as_deref(), Some("Explore"));
}

#[test]
fn sessions_that_ended_are_dropped() {
    let mut monitor = MachineMonitor::default();
    monitor.plan(session("idle", 0), Limits::LOCAL, NOW);
    monitor.plan(Discovery::default(), Limits::LOCAL, NOW);
    assert!(monitor.views("local", NOW).is_empty());
}

#[test]
fn one_poll_reads_no_more_than_its_budget() {
    let limits = Limits {
        initial_window: 1000,
        read_max: 600,
        poll_max: 700,
    };
    let mut monitor = MachineMonitor::default();
    let mut discovery = session("busy", 1000);
    discovery.sessions[0].subagents.push(FoundSubagent {
        id: "a1".into(),
        meta: None,
        transcript: Some(FileStat {
            path: "/t/a1.jsonl".into(),
            size: 1000,
        }),
    });
    let requests = monitor.plan(discovery, limits, NOW);
    assert_eq!(
        requests.iter().map(|r| r.max).collect::<Vec<_>>(),
        vec![600, 100]
    );
}

#[test]
fn many_recent_edits_of_one_file_warn_and_old_ones_do_not() {
    let limits = Limits::LOCAL;
    let edit = |i: u32| {
        format!(
            "{{\"type\":\"assistant\",\"timestamp\":\"2026-12-03T12:34:50.000Z\",\"message\":{{\"id\":\"e{i}\",\"content\":[{{\"type\":\"tool_use\",\"id\":\"t{i}\",\"name\":\"Edit\",\"input\":{{\"file_path\":\"/w/a.rs\"}}}}]}}}}\n"
        )
    };
    let text: String = (0..8).map(edit).collect();
    let mut monitor = MachineMonitor::default();
    monitor.plan(session("busy", text.len() as u64), limits, NOW);
    monitor.apply(&[chunk(0, text.len() as u64, &text)], limits);
    let warned = |at: i64| {
        monitor.views("local", at)[0]
            .warnings
            .iter()
            .any(|w| matches!(w, Warning::RepeatedEdit { count: 8, .. }))
    };
    assert!(warned(NOW));
    assert!(!warned(NOW + 20 * 60_000));
}

#[test]
fn a_given_name_comes_first_then_the_title_then_the_folder() {
    let file = |extra: &str| {
        crate::session_file::parse(
            format!(r#"{{"pid":7,"sessionId":"s-1","cwd":"/work/proj"{extra}}}"#).as_bytes(),
        )
        .unwrap()
    };
    let mut titled = TranscriptStats::default();
    titled.title = Some("Fix the tab height".into());
    let untitled = TranscriptStats::default();
    let derived = file(r#","name":"proj-76","nameSource":"derived""#);
    assert_eq!(name(&derived, &titled), "Fix the tab height");
    assert_eq!(name(&derived, &untitled), "proj-76");
    let given = file(r#","name":"release prep","nameSource":"user""#);
    assert_eq!(name(&given, &titled), "release prep");
    assert_eq!(name(&file(""), &untitled), "proj");
}

#[test]
fn the_newest_copy_with_numbers_is_kept_across_polls() {
    let mut monitor = MachineMonitor::default();
    let reset = NOW / 1000 + 3600;
    let mut found = session("idle", 0);
    // The newest copy is a session's first draw, before any numbers.
    found.recent = vec![
        copy("new", NOW - 1_000, None),
        copy("ended", NOW - 600_000, Some((34.0, reset))),
    ];
    monitor.plan(found, Limits::LOCAL, NOW);
    let last = monitor.last_usage().unwrap();
    assert_eq!((last.session.as_str(), last.at), ("ended", NOW - 600_000));
    assert_eq!(last.five_hour.unwrap().used_percentage, 34.0);

    // The copy has dropped out of the newest few; what was found stays.
    let mut found = session("idle", 0);
    found.recent = vec![copy("new", NOW, None)];
    monitor.plan(found, Limits::LOCAL, NOW);
    assert_eq!(monitor.last_usage().unwrap().session, "ended");

    let mut found = session("idle", 0);
    found.recent = vec![copy("new", NOW + 5_000, Some((40.0, reset)))];
    monitor.plan(found, Limits::LOCAL, NOW + 5_000);
    assert_eq!(monitor.last_usage().unwrap().session, "new");
}

#[test]
fn usage_comes_from_the_newest_copy_and_drops_windows_that_reset() {
    let window = |used: f64, reset: i64| {
        Some(crate::LimitWindow {
            used_percentage: used,
            resets_at: Some(reset),
        })
    };
    let last = [
        LastUsage {
            session: "old".into(),
            at: NOW - 3_600_000,
            five_hour: window(10.0, NOW + 60_000),
            seven_day: None,
        },
        LastUsage {
            session: "s-1".into(),
            at: NOW - 600_000,
            five_hour: window(34.0, NOW - 1),
            seven_day: window(4.0, NOW + 86_400_000),
        },
    ];
    let mut monitor = MachineMonitor::default();
    monitor.plan(session("idle", 0), Limits::LOCAL, NOW);
    let views = monitor.views("local", NOW);
    let usage = crate::Snapshot::build(NOW, Vec::new(), views.clone(), &last).usage;
    assert_eq!(usage.as_of, Some(NOW - 600_000));
    assert_eq!(usage.five_hour, None, "its five hours have reset");
    assert_eq!(usage.seven_day.unwrap().used_percentage, 4.0);
    assert_eq!(usage.source.as_deref(), Some("local/s-1"));

    let usage = crate::Snapshot::build(NOW + 86_400_000, Vec::new(), views, &last).usage;
    assert_eq!(usage, crate::UsageView::default(), "every window has reset");
}

#[test]
fn one_session_writing_a_file_under_two_spellings_is_no_conflict() {
    let limits = Limits::LOCAL;
    let edit = |i: u32, path: &str| {
        format!(
            "{{\"type\":\"assistant\",\"timestamp\":\"2026-12-03T12:34:5{i}.000Z\",\"message\":{{\"id\":\"e{i}\",\"content\":[{{\"type\":\"tool_use\",\"id\":\"t{i}\",\"name\":\"Edit\",\"input\":{{\"file_path\":\"{path}\"}}}}]}}}}\n"
        )
    };
    let text = [edit(1, "E:/w/a.rs"), edit(2, "e:/w/A.rs")].concat();
    let mut monitor = MachineMonitor::default();
    monitor.plan(session("busy", text.len() as u64), limits, NOW);
    monitor.apply(&[chunk(0, text.len() as u64, &text)], limits);
    let mine = monitor.views("local", NOW).remove(0);
    let at = mine.edited[1].1;
    let files = |snapshot: crate::Snapshot| {
        snapshot
            .conflicts
            .iter()
            .filter(|c| matches!(c, crate::Conflict::SameFile { .. }))
            .count()
    };
    let alone = crate::Snapshot::build(at, Vec::new(), vec![mine.clone()], &[]);
    assert_eq!(files(alone), 0);

    let mut other = mine.clone();
    other.key = "local/s-2".into();
    other.edited = vec![(r"E:\w\a.rs".into(), at)];
    let both = crate::Snapshot::build(at, Vec::new(), vec![mine, other], &[]);
    assert_eq!(files(both), 1);
}

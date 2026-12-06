use super::*;
use crate::transcript::TranscriptStats;
use serde_json::json;

const T0: &str = "2026-12-05T09:00:00.000Z";
const AT0: i64 = 1_796_461_200_000;
const PIPE_A: &str = r"\\.\pipe\LOCAL\cc-msg-aaaa";
const PIPE_B: &str = r"\\.\pipe\LOCAL\cc-msg-bbbb";

fn send_line(at: &str, input: Value) -> String {
    json!({
        "type": "assistant",
        "timestamp": at,
        "message": {
            "id": format!("m-{at}"),
            "content": [{"type": "tool_use", "id": "t1", "name": "SendMessage", "input": input}],
        },
    })
    .to_string()
}

fn queue_line(at: &str, operation: &str, content: &str) -> String {
    json!({"type": "queue-operation", "operation": operation, "timestamp": at, "sessionId": "s", "content": content})
        .to_string()
}

fn notes_of(lines: &[String]) -> Vec<Note> {
    let mut stats = TranscriptStats::default();
    for line in lines {
        stats.record(line.as_bytes());
    }
    stats.messages.into_iter().collect()
}

#[test]
fn reads_both_shapes_of_a_send() {
    let notes = notes_of(&[
        send_line(
            T0,
            json!({"to": "a86b", "message": "Please rebase.\nThen test.", "summary": "Ask to rebase"}),
        ),
        send_line(
            T0,
            json!({
                "to": format!("uds:{PIPE_B}"), "recipient": format!("uds:{PIPE_B}"),
                "recipient_kind": "session", "type": "message", "content": "short",
                "message": "Merged.\nAll green.", "summary": "Tell lead the merge is done",
            }),
        ),
        send_line(
            T0,
            json!({"to": "lead-1", "recipient": "lead-1", "recipient_kind": "name", "type": "message", "message": "Done.\nDetails follow."}),
        ),
        send_line(
            T0,
            json!({"to": "a1", "recipient": "a1", "recipient_kind": "agent", "message": "Go"}),
        ),
    ]);
    assert_eq!(notes.len(), 4);
    assert!(notes.iter().all(|n| n.sent && n.at == AT0));
    assert_eq!(notes[0].peer, Address::Unknown("a86b".into()));
    assert_eq!(notes[0].summary, "Ask to rebase");
    assert_eq!(notes[1].peer, Address::Socket(PIPE_B.into()));
    assert_eq!(notes[1].summary, "Tell lead the merge is done");
    // Without a summary, the message's first line stands for it.
    assert_eq!(notes[2].peer, Address::Name("lead-1".into()));
    assert_eq!(notes[2].summary, "Done.…");
    assert_eq!(notes[3].peer, Address::Agent("a1".into()));
}

#[test]
fn reads_queued_messages_and_passes_over_other_queued_text() {
    let cross = format!(
        "<cross-session-message from=\"uds:{PIPE_A}\" from-session=\"local_s-a\" from-name=\"lead &amp; co\" from-mode=\"bypass\">\nMerged.\nAll green.\n</cross-session-message>"
    );
    let notes = notes_of(&[
        queue_line(T0, "enqueue", &cross),
        queue_line(
            T0,
            "enqueue",
            "<agent-message from=\"a3c4\">\nFound it.\n</agent-message>",
        ),
        // The same message leaving the queue, a task's result, and a typed prompt are not messages.
        queue_line(T0, "remove", &cross),
        queue_line(T0, "dequeue", ""),
        queue_line(
            T0,
            "enqueue",
            "<task-notification>\n<task-id>x</task-id>\n</task-notification>",
        ),
        queue_line(T0, "enqueue", "<agent-messages>not this</agent-messages>"),
        queue_line(T0, "enqueue", "plain text the user typed"),
    ]);
    assert_eq!(notes.len(), 2);
    let (a, b) = (&notes[0], &notes[1]);
    assert!(!a.sent && !b.sent);
    assert_eq!(a.peer, Address::Socket(PIPE_A.into()));
    assert_eq!(a.peer_name.as_deref(), Some("lead & co"));
    assert_eq!(a.peer_session.as_deref(), Some("s-a"));
    assert_eq!(a.summary, "Merged.…");
    assert_eq!(b.peer, Address::Agent("a3c4".into()));
    assert_eq!(b.summary, "Found it.");
    // The text is hashed, not kept: the sender's record of the same text gives the same hash.
    let send = notes_of(&[send_line(
        T0,
        json!({"to": "x", "message": "Merged.\nAll green.", "summary": "s"}),
    )]);
    assert_eq!(send[0].digest, a.digest);
    assert!(!format!("{a:?}").contains("All green"));
}

#[test]
fn keeps_a_short_summary_and_the_latest_thirty() {
    let long = "가".repeat(300);
    let notes = notes_of(&[send_line(
        T0,
        json!({"to": "x", "message": "body", "summary": long}),
    )]);
    assert_eq!(notes[0].summary.chars().count(), SUMMARY_MAX + 1);
    assert!(notes[0].summary.ends_with('…'));
    let lines: Vec<String> = (0..40)
        .map(|i| send_line(T0, json!({"to": "x", "message": format!("m{i}")})))
        .collect();
    let notes = notes_of(&lines);
    assert_eq!(notes.len(), MESSAGES_KEPT);
    assert_eq!(notes[0].summary, "m10");
    assert_eq!(notes.last().unwrap().summary, "m39");
}

fn entry(key: &str, name: &str, file_name: &str, socket: &str, agents: &[(&str, &str)]) -> Entry {
    Entry {
        key: key.into(),
        session_id: key.rsplit('/').next().unwrap().into(),
        name: name.into(),
        file_name: Some(file_name.into()),
        socket: Some(socket.into()),
        agents: agents
            .iter()
            .map(|(id, n)| ((*id).into(), (*n).into()))
            .collect(),
    }
}

fn owned(session: &str, agent: Option<&str>, note: Note) -> Owned {
    Owned {
        session: session.into(),
        agent: agent.map(Into::into),
        note,
    }
}

fn note(at: i64, sent: bool, peer: Address, summary: &str, body: &str) -> Note {
    Note {
        at,
        sent,
        peer,
        peer_name: None,
        peer_session: None,
        summary: summary.into(),
        digest: digest(body),
    }
}

fn entries() -> Vec<Entry> {
    vec![
        entry(
            "local/s-a",
            "Lead",
            "lead-1",
            PIPE_A,
            &[("a1", "find the poll")],
        ),
        entry("local/s-b", "Worker", "worker-2", PIPE_B, &[]),
    ]
}

#[test]
fn shows_a_message_once_when_both_sides_recorded_it() {
    let sent = note(
        AT0,
        true,
        Address::Name("worker-2".into()),
        "Merge done",
        "Merged.",
    );
    let mut got = note(
        AT0 - 8_000,
        false,
        Address::Socket(PIPE_A.into()),
        "Merged.",
        "Merged.",
    );
    got.peer_name = Some("lead-1".into());
    let messages = resolve(
        &entries(),
        &[
            owned("local/s-b", None, got),
            owned("local/s-a", None, sent),
        ],
    );
    assert_eq!(messages.len(), 1);
    let m = &messages[0];
    assert_eq!(m.summary, "Merge done");
    assert_eq!(m.from.session.as_deref(), Some("local/s-a"));
    assert_eq!(m.from.name, "Lead");
    assert_eq!(m.to.session.as_deref(), Some("local/s-b"));
    assert_eq!(m.to.name, "Worker");
    // The same text sent again later is another message.
    let again = note(
        AT0 + 600_000,
        true,
        Address::Name("worker-2".into()),
        "Merge done",
        "Merged.",
    );
    let messages = resolve(&entries(), &[owned("local/s-a", None, again)]);
    assert_eq!(messages.len(), 1);
    assert_ne!(
        resolve(
            &entries(),
            &[
                owned(
                    "local/s-a",
                    None,
                    note(AT0, true, Address::Name("worker-2".into()), "x", "Merged.")
                ),
                owned(
                    "local/s-a",
                    None,
                    note(
                        AT0 + 600_000,
                        true,
                        Address::Name("worker-2".into()),
                        "x",
                        "Merged."
                    )
                ),
            ]
        )
        .iter()
        .map(|m| m.id.clone())
        .collect::<std::collections::HashSet<_>>()
        .len(),
        1
    );
}

#[test]
fn matches_subagents_and_sockets_and_leaves_unknown_names_as_they_are() {
    let notes = [
        owned(
            "local/s-a",
            None,
            note(AT0, true, Address::Agent("a1".into()), "go", "go"),
        ),
        owned(
            "local/s-a",
            None,
            note(
                AT0 + 1,
                false,
                Address::Agent("a1".into()),
                "found",
                "found",
            ),
        ),
        owned(
            "local/s-b",
            None,
            note(AT0 + 2, true, Address::Socket(PIPE_A.into()), "hi", "hi"),
        ),
        owned(
            "local/s-a",
            Some("a1"),
            note(AT0 + 3, true, Address::Unknown("worker-2".into()), "w", "w"),
        ),
        owned(
            "local/s-b",
            None,
            note(AT0 + 4, true, Address::Name("gone-9".into()), "bye", "bye"),
        ),
        owned(
            "local/s-b",
            None,
            note(
                AT0 + 5,
                true,
                Address::Socket(r"\\.\pipe\LOCAL\cc-msg-ffff".into()),
                "?",
                "?",
            ),
        ),
    ];
    let m = resolve(&entries(), &notes);
    assert_eq!(m.len(), 6);
    assert_eq!(
        (m[0].to.session.as_deref(), m[0].to.agent.as_deref()),
        (Some("local/s-a"), Some("a1"))
    );
    assert_eq!(m[0].to.name, "find the poll");
    assert_eq!(m[1].from.agent.as_deref(), Some("a1"));
    assert_eq!(m[1].to.name, "Lead");
    assert_eq!(m[2].to.session.as_deref(), Some("local/s-a"));
    assert_eq!(m[3].from.agent.as_deref(), Some("a1"));
    assert_eq!(m[3].to.session.as_deref(), Some("local/s-b"));
    assert_eq!(
        m[4].to,
        Party {
            session: None,
            agent: None,
            name: "gone-9".into()
        }
    );
    assert_eq!(m[5].to.name, "cc-msg-ffff");
}

#[test]
fn each_session_gets_the_latest_of_its_own() {
    let mut views = Vec::new();
    let notes: Vec<Owned> = (0..35)
        .map(|i| {
            owned(
                "local/s-a",
                None,
                note(
                    AT0 + i,
                    true,
                    Address::Name("worker-2".into()),
                    &format!("m{i}"),
                    &format!("m{i}"),
                ),
            )
        })
        .collect();
    for key in ["local/s-a", "local/s-b", "local/s-c"] {
        let mut view = sample_view();
        view.key = key.into();
        views.push(view);
    }
    attach(&mut views, &entries(), &notes);
    assert_eq!(views[0].messages.len(), MESSAGES_KEPT);
    assert_eq!(views[0].messages[0].summary, "m5");
    assert_eq!(views[1].messages.len(), MESSAGES_KEPT);
    assert!(views[2].messages.is_empty());
}

fn sample_view() -> SessionView {
    use crate::transcript::{Activity, Tokens};
    use crate::view::{ContextView, State};
    SessionView {
        key: String::new(),
        machine: "local".into(),
        program: crate::ended::Program::Claude,
        session_id: String::new(),
        pid: 0,
        name: String::new(),
        title: None,
        cwd: None,
        entrypoint: None,
        version: None,
        state: State::Idle,
        waiting_for: None,
        state_since: None,
        started_at: None,
        activity: Activity::None,
        model: None,
        effort: None,
        context: ContextView {
            used: 0,
            window: 1,
            window_known: false,
            percent: 0.0,
        },
        tokens: Tokens::default(),
        partial: false,
        cost_usd: None,
        tools: 0,
        errors: 0,
        compactions: 0,
        last_prompt: None,
        git_branch: None,
        last_activity: None,
        subagents: Vec::new(),
        events: Vec::new(),
        warnings: Vec::new(),
        messages: Vec::new(),
        resources: None,
        edited: Vec::new(),
        limits: None,
        rate_limited_until: None,
        codex_limits: None,
    }
}

#[test]
fn a_poll_shows_two_sessions_their_one_message() {
    use crate::discovery::{Chunk, Discovery, FileStat, FoundSession};
    use crate::monitor::{Limits, MachineMonitor};
    let found = |pid: u32, id: &str, name: &str, pipe: &str| FoundSession {
        file: crate::session_file::parse(
            json!({"pid": pid, "sessionId": id, "name": name, "messagingSocketPath": pipe})
                .to_string()
                .as_bytes(),
        )
        .unwrap(),
        transcript: Some(FileStat {
            path: format!("/t/{id}.jsonl"),
            size: 0,
        }),
        subagents: Vec::new(),
        statusline: None,
    };
    let sent = send_line(
        T0,
        json!({"to": "worker-2", "recipient": "worker-2", "recipient_kind": "name", "type": "message", "message": "Merged.", "summary": "Merge done"}),
    ) + "\n";
    let got = queue_line(
        "2026-12-05T09:00:01.000Z",
        "enqueue",
        &format!(
            "<cross-session-message from=\"uds:{PIPE_A}\" from-name=\"lead-1\">\nMerged.\n</cross-session-message>"
        ),
    ) + "\n";
    let mut sessions = vec![
        found(1, "s-a", "lead-1", PIPE_A),
        found(2, "s-b", "worker-2", PIPE_B),
    ];
    sessions[0].transcript.as_mut().unwrap().size = sent.len() as u64;
    sessions[1].transcript.as_mut().unwrap().size = got.len() as u64;
    let mut monitor = MachineMonitor::default();
    let discovery = Discovery {
        sessions,
        ..Discovery::default()
    };
    monitor.plan(discovery, Limits::LOCAL, AT0);
    let chunk = |id: &str, text: &str| Chunk {
        path: format!("/t/{id}.jsonl"),
        offset: 0,
        size: text.len() as u64,
        bytes: text.as_bytes().to_vec(),
    };
    monitor.apply(&[chunk("s-a", &sent), chunk("s-b", &got)], Limits::LOCAL);
    let views = monitor.views("local", AT0);
    let of = |key: &str| &views.iter().find(|v| v.key == key).unwrap().messages;
    let (a, b) = (of("local/s-a"), of("local/s-b"));
    assert_eq!(a.len(), 1);
    assert_eq!(a, b);
    assert_eq!(a[0].from.name, "lead-1");
    assert_eq!(a[0].to.session.as_deref(), Some("local/s-b"));
    assert_eq!(a[0].summary, "Merge done");
    let json = serde_json::to_value(&views[0]).unwrap();
    assert!(json["messages"][0]["from"]["session"].is_string());
}

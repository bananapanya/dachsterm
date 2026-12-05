use super::*;
use std::path::{Path, PathBuf};

const NOW: i64 = 1_796_301_296_789;
const DAY: i64 = 86_400_000;

fn id(n: usize) -> String {
    format!("00000000-0000-4000-8000-{n:012}")
}

/// The start of a transcript as Claude Code writes it: records without a folder, a command, then
/// the first request, and the answer.
fn transcript(cwd: &str, prompt: &str) -> String {
    let lines = [
        serde_json::json!({"type": "mode", "mode": "normal", "sessionId": "x"}),
        serde_json::json!({"type": "user", "isMeta": true, "cwd": cwd,
            "message": {"role": "user", "content": "<local-command-caveat>x</local-command-caveat>"}}),
        serde_json::json!({"type": "user", "cwd": cwd, "gitBranch": "feat/x",
            "message": {"role": "user", "content": "<command-name>/clear</command-name>"}}),
        serde_json::json!({"type": "user", "cwd": cwd, "gitBranch": "feat/x",
            "message": {"role": "user", "content": [{"type": "text", "text": prompt}]}}),
        serde_json::json!({"type": "assistant", "cwd": cwd,
            "message": {"content": [{"type": "text", "text": "ANSWER-TEXT"}]}}),
    ];
    lines.iter().map(|l| format!("{l}\n")).collect()
}

fn found(n: usize, modified: i64, head: Option<String>) -> FoundEnded {
    FoundEnded::new(
        Program::Claude,
        format!("/h/.claude/projects/p/{}.jsonl", id(n)),
        modified,
        head.map(String::into_bytes),
    )
}

#[test]
fn the_head_gives_folder_branch_and_the_first_request_only() {
    let head = parse_head(transcript("/work/a", "fix the build\nand more").as_bytes()).unwrap();
    assert_eq!(head.cwd, "/work/a");
    assert_eq!(head.git_branch.as_deref(), Some("feat/x"));
    assert_eq!(head.first_prompt.as_deref(), Some("fix the build…"));
    let long = "가".repeat(300);
    let head = parse_head(transcript("/w", &long).as_bytes()).unwrap();
    assert_eq!(head.first_prompt.unwrap().chars().count(), 121);
}

#[test]
fn a_damaged_or_empty_head_is_skipped() {
    assert_eq!(parse_head(b""), None);
    assert_eq!(parse_head(b"not json\n{broken\n"), None);
    // Records without a folder: a session that never got a request.
    assert_eq!(parse_head(b"{\"type\":\"mode\"}\n"), None);
    // A line cut at the end of what was read is not parsed half.
    assert_eq!(parse_head(br#"{"type":"user","cwd":"/w""#), None);
    let head = parse_head(b"garbage\n{\"cwd\":\"/w\"}\n").unwrap();
    assert_eq!((head.cwd.as_str(), head.first_prompt), ("/w", None));
}

#[test]
fn leaves_out_running_old_and_unnamed_files_and_keeps_twenty() {
    let mut reader = EndedReader::default();
    let mut files: Vec<FoundEnded> = (0..25)
        .map(|n| found(n, NOW - n as i64 * 1000, Some(transcript("/w", "go"))))
        .collect();
    files.push(found(30, NOW - 8 * DAY, Some(transcript("/w", "old"))));
    files.push(FoundEnded {
        path: "/h/.claude/projects/p/not a session.jsonl".into(),
        ..found(31, NOW, Some(transcript("/w", "x")))
    });
    files.push(found(32, NOW, Some("broken".into())));
    files.reverse();
    let live = id(0);
    let views = reader.views("wsl:U", files, &[live.as_str()], NOW, |_| None);
    assert_eq!(views.len(), ENDED_MAX);
    assert_eq!(
        views[0].session_id,
        id(1),
        "newest first, the running one left out"
    );
    assert_eq!(views[0].key, format!("wsl:U/{}", id(1)));
    assert_eq!(views[0].program, Program::Claude);
    assert!(
        views
            .iter()
            .all(|v| v.session_id != id(30) && v.session_id != id(32))
    );
}

#[test]
fn keeps_heads_it_has_and_checks_folders() {
    let mut reader = EndedReader::default();
    let first = vec![found(1, NOW, Some(transcript("/w/a", "one")))];
    reader.views("m", first, &[], NOW, |_| None);
    assert_eq!(reader.known(), vec![found(1, 0, None).path]);
    // Known: the script sends no head, and the folder it checked is used when it is the same one.
    let mut again = found(1, NOW, None);
    again.folder = Some(("/w/a".into(), false));
    let views = reader.views("m", vec![again.clone()], &[], NOW, |_| Some(true));
    assert_eq!(views[0].first_prompt.as_deref(), Some("one"));
    assert_eq!(views[0].folder_exists, Some(false));
    again.folder = Some(("/w/other".into(), true));
    assert_eq!(
        reader.views("m", vec![again], &[], NOW, |_| None)[0].folder_exists,
        None
    );
    // This PC: the caller checks.
    let views = reader.views("m", vec![found(1, NOW, None)], &[], NOW, |dir| {
        Some(dir == "/w/a")
    });
    assert_eq!(views[0].folder_exists, Some(true));
    // A file no longer among the newest is forgotten.
    reader.views("m", Vec::new(), &[], NOW, |_| None);
    assert!(reader.known().is_empty());
}

struct Temp(PathBuf);
impl Temp {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("am-ended-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Temp(dir)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn write(path: &Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

/// A transcript whose conversation goes on far past the part that is read.
fn long_transcript(cwd: &str) -> String {
    let mut text = transcript(cwd, "first request");
    let body = serde_json::json!({"type": "assistant",
        "message": {"content": [{"type": "text", "text": "BODY-".repeat(30_000)}]}});
    text.push_str(&format!("{body}\n"));
    text
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

#[test]
fn reads_only_the_start_of_this_pc_files() {
    let temp = Temp::new("fs");
    let claude = temp.0.join(".claude");
    let work = temp.0.join("work");
    std::fs::create_dir_all(&work).unwrap();
    let cwd = work.to_str().unwrap();
    write(
        &claude.join(format!("projects/p/{}.jsonl", id(1))),
        &long_transcript(cwd),
    );
    write(
        &claude.join(format!("projects/p/{}.jsonl", id(2))),
        "\u{0}\u{1}broken\n",
    );
    write(
        &claude.join(format!("projects/p/{}/subagents/agent-a1.jsonl", id(1))),
        &transcript(cwd, "subagent"),
    );
    write(
        &claude.join("projects/p/notes.jsonl"),
        &transcript(cwd, "x"),
    );

    let now = now_ms();
    let files = crate::fs::ended(&claude, now, &[]);
    assert_eq!(
        files.len(),
        2,
        "transcripts of sessions only, not subagents"
    );
    let long = files.iter().find(|f| f.path.contains(&id(1))).unwrap();
    assert_eq!(long.head.as_ref().unwrap().len() as u64, HEAD_MAX);
    let views = EndedReader::default().views("local", files.clone(), &[], now, |d| {
        Some(Path::new(d).is_dir())
    });
    assert_eq!(views.len(), 1, "the damaged file is left out");
    assert_eq!(views[0].cwd, cwd);
    assert_eq!(views[0].first_prompt.as_deref(), Some("first request"));
    assert_eq!(views[0].folder_exists, Some(true));
    let text = serde_json::to_string(&views).unwrap();
    assert!(!text.contains("BODY-") && !text.contains("ANSWER-TEXT"));
    // A path the caller knows is not read again.
    let known = vec![long.path.clone()];
    let again = crate::fs::ended(&claude, now, &known);
    assert!(
        again
            .iter()
            .find(|f| f.path == long.path)
            .unwrap()
            .head
            .is_none()
    );
    // Old files are left out.
    assert!(crate::fs::ended(&claude, now + 8 * DAY, &[]).is_empty());
}

#[test]
fn parses_the_listing_records() {
    const N: &str = "abc12345";
    let output = format!(
        "@@X\n\n@@{N}\n\
         @@E 1796301000 /h/.claude/projects/my p/{a}.jsonl\n{{\"cwd\":\"/w\"}}\n\n@@{N}\n\
         @@F 0\n/w\n@@{N}\n\
         @@E nope /h/x.jsonl\n\n@@{N}\n\
         @@E 1796301001 /h/.claude/projects/p/{b}.jsonl\n\n@@{N}\n",
        a = id(1),
        b = id(2)
    );
    let files = crate::protocol::parse_ended(output.as_bytes(), N)
        .unwrap()
        .unwrap();
    assert_eq!(files.len(), 2);
    assert_eq!(files[0].modified, 1_796_301_000_000);
    assert!(files[0].path.ends_with(&format!("my p/{}.jsonl", id(1))));
    assert_eq!(files[0].head.as_deref(), Some(&b"{\"cwd\":\"/w\"}\n"[..]));
    assert_eq!(files[0].folder, Some(("/w".into(), false)));
    assert_eq!(
        (files[1].head.as_ref(), files[1].folder.as_ref()),
        (None, None)
    );
    // Not asked for: no list at all, which is not the same as an empty one.
    assert_eq!(crate::protocol::parse_ended(b"", N).unwrap(), None);
}

/// Runs the listing with a real `sh` against a fake home: `/bin/sh` and `dash` on Unix, and the
/// `sh` of Git for Windows where it is on PATH. Skipped without one.
#[test]
fn the_listing_runs_under_sh() {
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
    // Forward slashes, which Git's `sh` on Windows takes as well.
    let root = temp.0.to_str().unwrap().replace('\\', "/");
    let claude = format!("{root}/it's .claude");
    let work = format!("{root}/work dir");
    std::fs::create_dir_all(&work).unwrap();
    let path = |n: usize| PathBuf::from(format!("{claude}/projects/my p/{}.jsonl", id(n)));
    write(&path(1), &long_transcript(&work));
    write(&path(2), &transcript(&format!("{root}/gone"), "second"));
    write(&path(3), &transcript(&work, "running"));
    write(
        &PathBuf::from(format!(
            "{claude}/projects/my p/{}/subagents/agent-a.jsonl",
            id(1)
        )),
        "{}\n",
    );
    for shell in shells {
        for known in [
            Vec::new(),
            vec![path(1).to_str().unwrap().replace('\\', "/")],
        ] {
            let script = crate::protocol::poll_script("nonce1234", &[], Some(&known));
            let output = Command::new(shell)
                .arg("-c")
                .arg(&script)
                .env("CLAUDE_CONFIG_DIR", &claude)
                // Not the user's own Codex rollouts.
                .env("CODEX_HOME", format!("{root}/no codex"))
                .output()
                .unwrap();
            let files = crate::protocol::parse_ended(&output.stdout, "nonce1234")
                .unwrap()
                .unwrap_or_else(|| panic!("{shell}: {}", String::from_utf8_lossy(&output.stderr)));
            assert_eq!(files.len(), 3, "{shell}: transcripts of sessions only");
            let first = files.iter().find(|f| f.path.contains(&id(1))).unwrap();
            assert!(first.modified > 0);
            assert_eq!(first.folder, Some((work.clone(), true)), "{shell}");
            if known.is_empty() {
                assert_eq!(first.head.as_ref().unwrap().len() as u64, HEAD_MAX);
            } else {
                assert_eq!(first.head, None, "{shell}: a known start is not sent");
            }
            let gone = files.iter().find(|f| f.path.contains(&id(2))).unwrap();
            assert_eq!(gone.folder, Some((format!("{root}/gone"), false)));

            let mut reader = EndedReader::default();
            if !known.is_empty() {
                reader.views(
                    "m",
                    vec![found_at(&path(1), long_transcript(&work))],
                    &[],
                    NOW,
                    |_| None,
                );
            }
            let views = reader.views("m", files, &[id(3).as_str()], now_ms(), |_| None);
            let ids: Vec<&str> = views.iter().map(|v| v.session_id.as_str()).collect();
            assert_eq!(ids.len(), 2, "{shell}: the running session is left out");
            let first = views.iter().find(|v| v.session_id == id(1)).unwrap();
            assert_eq!(first.first_prompt.as_deref(), Some("first request"));
            assert_eq!(first.folder_exists, Some(true));
            let gone = views.iter().find(|v| v.session_id == id(2)).unwrap();
            assert_eq!(gone.folder_exists, Some(false));
        }
    }
}

fn found_at(path: &Path, text: String) -> FoundEnded {
    FoundEnded::new(
        Program::Claude,
        path.to_str().unwrap().replace('\\', "/"),
        NOW,
        Some(text.into_bytes()),
    )
}

use super::*;
use serde_json::{Value, json};
use std::process::{Command, Stdio};

const DIR: &str = "/h/.claude";

fn found(settings: Option<&str>) -> Found {
    Found {
        dir: DIR.into(),
        settings: settings.map(|s| s.as_bytes().to_vec()),
        stamp: settings.map(|_| "1 2".into()),
        ..Found::default()
    }
}

fn settings_after(plan: &Plan) -> String {
    match plan.steps.as_slice() {
        [Step::Write(name, bytes)] if name == SETTINGS => String::from_utf8(bytes.clone()).unwrap(),
        steps => panic!("expected one settings write, got {steps:?}"),
    }
}

fn installed(before: &str, flavor: Flavor) -> String {
    settings_after(&install(&found(Some(before)), flavor).unwrap())
}

fn uninstalled(before: &str) -> String {
    settings_after(&uninstall(&found(Some(before)), Flavor::Sh).unwrap())
}

fn commands(settings: &Value, event: &str) -> Vec<String> {
    settings["hooks"][event]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|group| group["hooks"].as_array().unwrap().clone())
        .map(|handler| handler["command"].as_str().unwrap().to_owned())
        .collect()
}

/// A user's settings with hooks of their own, written as `JSON.stringify(_, null, 2)` writes it.
fn user_settings() -> String {
    r#"{
  "model": "opus",
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "say done"
          }
        ]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "check-bash",
            "timeout": 5
          }
        ]
      }
    ]
  },
  "statusLine": {
    "type": "command",
    "command": "my-line"
  }
}
"#
    .to_owned()
}

#[test]
fn a_missing_settings_file_gets_every_hook() {
    let before = found(None);
    let status = status(&before, Flavor::Sh).unwrap();
    assert_eq!(status.state, State::NotInstalled);
    assert_eq!(status.settings, "/h/.claude/settings.json");
    assert_eq!(status.events.len(), HOOKS.len());
    let plan = install(&before, Flavor::Sh).unwrap();
    assert!(!plan.backup, "nothing to back up");
    let text = settings_after(&plan);
    let value: Value = serde_json::from_str(&text).unwrap();
    for hook in HOOKS {
        let group = &value["hooks"][hook.event][0];
        assert_eq!(group["matcher"].as_str(), hook.matcher);
        assert_eq!(group["hooks"][0]["type"], "command");
        assert_eq!(
            group["hooks"][0]["command"].as_str().unwrap(),
            command(Flavor::Sh, hook.report)
        );
    }
    let after = found(Some(&text));
    let status = super::status(&after, Flavor::Sh).unwrap();
    assert_eq!(status.state, State::Installed);
    assert_eq!(status.found, HOOKS.len());
    // Setting up again changes nothing.
    assert_eq!(install(&after, Flavor::Sh).unwrap(), Plan::default());
}

#[test]
fn the_users_hooks_stay_and_undoing_gives_the_file_back() {
    let before = user_settings();
    let plan = install(&found(Some(&before)), Flavor::Sh).unwrap();
    assert!(plan.backup);
    let text = settings_after(&plan);
    let value: Value = serde_json::from_str(&text).unwrap();
    // The user's groups come first and are unchanged; the app's follow.
    assert_eq!(commands(&value, "Stop")[0], "say done");
    assert!(commands(&value, "Stop")[1].ends_with(MARK));
    assert_eq!(value["hooks"]["PreToolUse"][0]["matcher"], "Bash");
    assert_eq!(value["hooks"]["PreToolUse"][0]["hooks"][0]["timeout"], 5);
    assert_eq!(
        value["hooks"]["PreToolUse"][1]["matcher"],
        "AskUserQuestion"
    );
    assert_eq!(value["model"], "opus");
    assert_eq!(value["statusLine"]["command"], "my-line");
    // Key order is kept: `hooks` stays between `model` and `statusLine`.
    assert!(text.find("\"model\"") < text.find("\"hooks\""));
    assert!(text.find("\"hooks\"") < text.find("\"statusLine\""));
    assert_eq!(uninstalled(&text), before);
}

#[test]
fn undoing_keeps_a_users_handler_put_in_the_apps_group() {
    let text = installed("{}", Flavor::Sh);
    let mut value: Value = serde_json::from_str(&text).unwrap();
    value["hooks"]["Stop"][0]["hooks"]
        .as_array_mut()
        .unwrap()
        .push(json!({ "type": "command", "command": "mine" }));
    let edited = serde_json::to_string_pretty(&value).unwrap();
    let after: Value = serde_json::from_str(&uninstalled(&edited)).unwrap();
    assert_eq!(
        after,
        json!({ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "mine" }] }] } })
    );
}

#[test]
fn undoing_removes_every_hook_with_the_mark_and_nothing_else() {
    let old = format!("printf old {MARK}");
    let value = json!({
        "hooks": {
            "Stop": [
                { "hooks": [{ "type": "command", "command": old }] },
                { "hooks": [{ "type": "command", "command": "printf '\\033]777;DachsTerm;status;done\\007'" }] }
            ],
            "Elsewhere": [{ "hooks": [{ "type": "command", "command": old }] }]
        }
    });
    let text = serde_json::to_string_pretty(&value).unwrap();
    let status = status(&found(Some(&text)), Flavor::Sh).unwrap();
    assert_eq!(status.state, State::Changed, "an earlier version's hooks");
    assert_eq!(status.found, 2);
    let after: Value = serde_json::from_str(&uninstalled(&text)).unwrap();
    // A hand-copied example has no mark: it is the user's.
    assert_eq!(after["hooks"]["Stop"].as_array().unwrap().len(), 1);
    assert!(after["hooks"].get("Elsewhere").is_none());
}

#[test]
fn setting_up_again_replaces_an_earlier_versions_hooks() {
    let value = json!({
        "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": format!("old {MARK}") }] }] }
    });
    let text = serde_json::to_string_pretty(&value).unwrap();
    let after: Value = serde_json::from_str(&installed(&text, Flavor::Sh)).unwrap();
    assert_eq!(
        commands(&after, "Stop"),
        vec![command(Flavor::Sh, Report::Status("done"))]
    );
}

#[test]
fn the_files_own_indentation_and_line_ending_are_kept() {
    let before = "{\r\n\t\"model\": \"opus\"\r\n}\r\n";
    let text = installed(before, Flavor::PowerShell);
    assert!(
        text.starts_with("{\r\n\t\"model\": \"opus\",\r\n\t\"hooks\": {\r\n\t\t\"SessionStart\"")
    );
    assert!(!text.replace("\r\n", "").contains('\n'));
    assert!(text.ends_with("}\r\n"));
    assert_eq!(uninstalled(&text), before);
}

#[test]
fn a_file_it_cannot_read_is_never_changed() {
    for bad in [
        "{ not json",
        "[]",
        r#"{ "hooks": [] }"#,
        r#"{ "hooks": null }"#,
        r#"{ "hooks": { "Stop": {} } }"#,
    ] {
        let before = found(Some(bad));
        assert_eq!(
            status(&before, Flavor::Sh).unwrap().state,
            State::Invalid,
            "{bad}"
        );
        assert_eq!(
            install(&before, Flavor::Sh),
            Err(SetupError::InvalidSettings)
        );
        assert_eq!(
            uninstall(&before, Flavor::Sh),
            Err(SetupError::InvalidSettings)
        );
    }
    let mut large = found(None);
    large.settings_unreadable = true;
    assert_eq!(status(&large, Flavor::Sh).unwrap().state, State::Invalid);
    assert_eq!(install(&large, Flavor::Sh), Err(SetupError::TooLarge));
}

#[test]
fn undoing_where_nothing_was_set_up_is_refused() {
    assert_eq!(
        uninstall(&found(None), Flavor::Sh),
        Err(SetupError::NotInstalled)
    );
    assert_eq!(
        uninstall(&found(Some(&user_settings())), Flavor::Sh),
        Err(SetupError::NotInstalled)
    );
}

#[test]
fn a_file_changed_after_reading_is_not_written() {
    let dir = std::env::temp_dir().join(format!("dachsterm-hooks-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(SETTINGS), user_settings()).unwrap();
    let read = super::super::local::probe(&dir, "unused").unwrap();
    let plan = install(&read, Flavor::PowerShell).unwrap();
    std::fs::write(dir.join(SETTINGS), "{}\n").unwrap();
    assert_eq!(
        super::super::local::apply(&dir, &read, &plan),
        Err(SetupError::ChangedMeanwhile)
    );
    assert_eq!(std::fs::read_to_string(dir.join(SETTINGS)).unwrap(), "{}\n");
    // Read again, it is written, with the file before it kept as the backup.
    let read = super::super::local::probe(&dir, "unused").unwrap();
    let plan = install(&read, Flavor::PowerShell).unwrap();
    super::super::local::apply(&dir, &read, &plan).unwrap();
    assert_eq!(std::fs::read_to_string(dir.join(BACKUP)).unwrap(), "{}\n");
    let read = super::super::local::probe(&dir, "unused").unwrap();
    assert_eq!(
        status(&read, Flavor::PowerShell).unwrap().state,
        State::Installed
    );
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn the_launch_settings_hold_every_hook_and_fit_a_typed_line() {
    for flavor in [Flavor::Sh, Flavor::PowerShell] {
        let text = settings_json(flavor);
        let value: Value = serde_json::from_str(&text).unwrap();
        for hook in HOOKS {
            assert_eq!(
                commands(&value, hook.event),
                vec![command(flavor, hook.report)]
            );
        }
        // The `sh` form is typed at a server prompt or sent through tmux (4096 bytes at most,
        // with the folder and the rest of the line), quoted for any shell. This PC's goes in a file.
        if flavor == Flavor::Sh {
            assert!(text.len() < 2600, "{}", text.len());
        }
    }
}

/// Claude Code on Windows runs a hook with Git Bash unless it names PowerShell, so every Windows
/// hook names it, installed or given at the start; one that does not counts as changed.
#[test]
fn windows_hooks_name_powershell_as_their_shell() {
    let shells = |text: &str| -> Vec<Option<String>> {
        let value: Value = serde_json::from_str(text).unwrap();
        HOOKS
            .iter()
            .flat_map(|hook| value["hooks"][hook.event].as_array().unwrap().clone())
            .flat_map(|group| group["hooks"].as_array().unwrap().clone())
            .filter(|handler| handler["command"].as_str().unwrap().contains(MARK))
            .map(|handler| handler["shell"].as_str().map(str::to_owned))
            .collect()
    };
    for text in [
        settings_json(Flavor::PowerShell),
        installed("{}\n", Flavor::PowerShell),
    ] {
        let found = shells(&text);
        assert_eq!(found.len(), HOOKS.len());
        assert!(
            found.iter().all(|s| s.as_deref() == Some("powershell")),
            "{text}"
        );
    }
    for text in [settings_json(Flavor::Sh), installed("{}\n", Flavor::Sh)] {
        assert!(shells(&text).iter().all(Option::is_none), "{text}");
    }
    let without = installed("{}\n", Flavor::PowerShell)
        .replace(",\n            \"shell\": \"powershell\"", "");
    assert!(!without.contains("\"shell\""), "{without}");
    assert_eq!(
        status(&found(Some(&without)), Flavor::PowerShell)
            .unwrap()
            .state,
        State::Changed
    );
}

#[test]
fn commands_are_ascii_and_end_with_the_mark() {
    for flavor in [Flavor::Sh, Flavor::PowerShell] {
        for hook in HOOKS {
            let command = command(flavor, hook.report);
            assert!(command.is_ascii(), "{command}");
            assert!(command.ends_with(&format!(" {MARK}")), "{command}");
            assert!(!command.contains('\n'));
        }
    }
}

const SESSION: &str = "0b5c5d55-2f86-4a39-9c39-3b1f6b2b7d11";

/// The documented input shapes (hooks reference), with a field that must not be taken for one read.
fn input(event: &str) -> String {
    json!({
        "session_id": SESSION,
        "transcript_path": "/t.jsonl",
        "cwd": "/w/폴더",
        "hook_event_name": event,
        "agent_id": "agent-abc123",
        "agent_type": "my-plugin:reviewer",
        "last_assistant_message": "said \"x\"; done",
    })
    .to_string()
}

fn expected_sequence(report: Report) -> String {
    let body = match report {
        Report::Status(state) => format!("status;{state}"),
        Report::Session => format!("agent;session;claude;{SESSION}"),
        Report::Subagent(action) => format!("agent;{action};agent-abc123;my-plugin/reviewer"),
    };
    format!("\u{1b}]777;DachsTerm;{body}\u{7}")
}

fn check_output(stdout: &[u8], report: Report) {
    let text = std::str::from_utf8(stdout).unwrap();
    let value: Value = serde_json::from_str(text).unwrap_or_else(|_| panic!("{text:?}"));
    assert_eq!(value["terminalSequence"], expected_sequence(report));
}

fn run(mut program: Command, stdin: &str) -> Option<Vec<u8>> {
    program
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    let mut child = program.spawn().ok()?;
    use std::io::Write;
    child
        .stdin
        .take()
        .unwrap()
        .write_all(stdin.as_bytes())
        .unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    Some(output.stdout)
}

/// Run the way Claude Code runs a hook outside Windows. Skipped where no `sh` is found.
#[test]
fn sh_commands_print_the_report() {
    for hook in HOOKS {
        let mut sh = Command::new("sh");
        sh.args(["-c", &command(Flavor::Sh, hook.report)]);
        let Some(stdout) = run(sh, &input(hook.event)) else {
            eprintln!("no sh: skipped");
            return;
        };
        check_output(&stdout, hook.report);
    }
    // No session ID: nothing is printed, and the hook still succeeds.
    let mut sh = Command::new("sh");
    sh.args(["-c", &command(Flavor::Sh, Report::Session)]);
    assert_eq!(run(sh, "{}").unwrap(), b"");
}

/// Run the way Claude Code on Windows runs a hook (measured with Claude Code 2.1.337).
#[cfg(windows)]
#[test]
fn powershell_commands_print_the_report() {
    let powershell = |command: &str| {
        let mut ps = Command::new("powershell.exe");
        ps.args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            command,
        ]);
        ps
    };
    for hook in HOOKS {
        let stdout = run(
            powershell(&command(Flavor::PowerShell, hook.report)),
            &input(hook.event),
        )
        .unwrap();
        check_output(&stdout, hook.report);
    }
    let stdout = run(
        powershell(&command(Flavor::PowerShell, Report::Session)),
        "{}",
    )
    .unwrap();
    assert_eq!(stdout, b"");
}

use super::*;
use std::path::{Path, PathBuf};

const DIR: &str = "/h/.claude";
const OURS: &str = "/bin/sh '/h/.claude/agent-monitor-statusline.sh'";

fn found(settings: Option<&str>) -> Found {
    Found {
        dir: DIR.into(),
        settings: settings.map(|s| s.as_bytes().to_vec()),
        stamp: settings.map(|_| "1 2".into()),
        ..Found::default()
    }
}

fn written<'a>(plan: &'a Plan, name: &str) -> Option<&'a str> {
    plan.steps.iter().find_map(|step| match step {
        Step::Write(n, bytes) if n == name => Some(std::str::from_utf8(bytes).unwrap()),
        _ => None,
    })
}

/// The folder after `plan`, as `found` would read it next time.
fn after(before: &Found, plan: &Plan) -> Found {
    let mut next = before.clone();
    for step in &plan.steps {
        match step {
            Step::Write(name, bytes) if name == SETTINGS => next.settings = Some(bytes.clone()),
            Step::Write(name, bytes) if name == RECORD => next.record = Some(bytes.clone()),
            Step::Write(_, _) => next.script = true,
            Step::Remove(name) if name == RECORD => next.record = None,
            Step::Remove(_) => next.script = false,
        }
    }
    next
}

#[test]
fn a_missing_settings_file_gets_only_the_status_line() {
    let before = found(None);
    assert_eq!(
        status(&before, Flavor::Sh).unwrap().state,
        State::NotInstalled
    );
    let plan = install(&before, Flavor::Sh).unwrap();
    assert!(!plan.backup, "nothing to back up");
    assert_eq!(
        written(&plan, SETTINGS).unwrap(),
        format!(
            "{{\n  \"statusLine\": {{\n    \"type\": \"command\",\n    \"command\": {}\n  }}\n}}\n",
            serde_json::to_string(OURS).unwrap()
        )
    );
    let record: serde_json::Value = serde_json::from_str(written(&plan, RECORD).unwrap()).unwrap();
    assert_eq!(record["statusLine"], serde_json::Value::Null);
    let script = written(&plan, "agent-monitor-statusline.sh").unwrap();
    assert!(script.contains("d='/h/.claude/agent-monitor'"));
    assert!(script.contains("p=''"));
    // Steps run in order: the script exists before `statusLine` names it.
    assert!(matches!(plan.steps.last(), Some(Step::Write(n, _)) if n == SETTINGS));

    let next = after(&before, &plan);
    let status = status(&next, Flavor::Sh).unwrap();
    assert_eq!(status.state, State::Installed);
    assert!(status.ours);
    let undo = uninstall(&next, Flavor::Sh).unwrap();
    assert_eq!(written(&undo, SETTINGS).unwrap(), "{}\n");
}

#[test]
fn other_keys_keep_their_order_and_text() {
    let text = "{\n  \"model\": \"opus\",\n  \"permissions\": {\n    \"allow\": [\"Bash(ls)\"],\n    \"deny\": []\n  },\n  \"alpha\": 1.50\n}\n";
    let before = found(Some(text));
    let plan = install(&before, Flavor::Sh).unwrap();
    assert!(plan.backup);
    let settings = written(&plan, SETTINGS).unwrap();
    assert!(
        settings.starts_with("{\n  \"model\": \"opus\",\n  \"permissions\": {\n    \"allow\": [\"Bash(ls)\"],\n    \"deny\": []\n  },\n  \"alpha\": 1.50,\n  \"statusLine\": {"),
        "{settings}"
    );
    // Undoing gives back the very bytes.
    let undo = uninstall(&after(&before, &plan), Flavor::Sh).unwrap();
    assert_eq!(written(&undo, SETTINGS).unwrap(), text);
}

#[test]
fn an_existing_status_line_keeps_running_and_comes_back_exactly() {
    let text = "{\n  \"statusLine\": {\n    \"type\": \"command\",\n    \"command\": \"~/.claude/statusline.sh\",\n    \"padding\": 2\n  },\n  \"theme\": \"dark\"\n}\n";
    let before = found(Some(text));
    let status_before = status(&before, Flavor::Sh).unwrap();
    assert_eq!(status_before.state, State::NotInstalled);
    assert_eq!(
        status_before.previous.as_deref(),
        Some("~/.claude/statusline.sh")
    );
    let plan = install(&before, Flavor::Sh).unwrap();
    assert_eq!(
        written(&plan, SETTINGS).unwrap(),
        format!(
            "{{\n  \"statusLine\": {{\n    \"type\": \"command\",\n    \"command\": {},\n    \"padding\": 2\n  }},\n  \"theme\": \"dark\"\n}}\n",
            serde_json::to_string(OURS).unwrap()
        )
    );
    let script = written(&plan, "agent-monitor-statusline.sh").unwrap();
    assert!(script.contains("p='~/.claude/statusline.sh'"), "{script}");

    let next = after(&before, &plan);
    let installed = status(&next, Flavor::Sh).unwrap();
    assert_eq!(installed.state, State::Installed);
    assert_eq!(
        installed.previous.as_deref(),
        Some("~/.claude/statusline.sh")
    );
    let undo = uninstall(&next, Flavor::Sh).unwrap();
    assert!(undo.backup);
    assert_eq!(written(&undo, SETTINGS).unwrap(), text);
    assert!(
        undo.steps
            .contains(&Step::Remove("agent-monitor-statusline.sh".into()))
    );
    assert!(undo.steps.contains(&Step::Remove(RECORD.into())));
}

#[test]
fn setting_up_twice_never_wraps_the_script_around_itself() {
    let text = "{\n  \"statusLine\": {\n    \"type\": \"command\",\n    \"command\": \"echo hi\"\n  }\n}\n";
    let before = found(Some(text));
    let next = after(&before, &install(&before, Flavor::Sh).unwrap());
    let again = install(&next, Flavor::Sh).unwrap();
    assert!(!again.backup);
    assert_eq!(written(&again, SETTINGS), None, "settings stay as they are");
    let script = written(&again, "agent-monitor-statusline.sh").unwrap();
    assert!(script.contains("p='echo hi'"), "{script}");
    let record = written(&again, RECORD).unwrap();
    assert!(
        record.contains("echo hi"),
        "the replaced value is still kept"
    );
    assert_eq!(after(&next, &again).settings, next.settings);
}

#[test]
fn the_user_guide_script_of_the_same_name_is_not_run_or_put_back() {
    let text =
        r#"{"statusLine":{"type":"command","command":"sh ~/.claude/agent-monitor-statusline.sh"}}"#;
    let before = found(Some(text));
    assert_eq!(status(&before, Flavor::Sh).unwrap().previous, None);
    let plan = install(&before, Flavor::Sh).unwrap();
    assert!(
        written(&plan, "agent-monitor-statusline.sh")
            .unwrap()
            .contains("p=''")
    );
    assert!(
        written(&plan, RECORD)
            .unwrap()
            .contains("\"statusLine\": null")
    );
    let undo = uninstall(&after(&before, &plan), Flavor::Sh).unwrap();
    assert_eq!(written(&undo, SETTINGS).unwrap(), "{}\n");
}

#[test]
fn a_status_line_changed_since_stays_when_undoing() {
    let before = found(Some("{}"));
    let mut next = after(&before, &install(&before, Flavor::Sh).unwrap());
    next.settings = Some(br#"{"statusLine":{"type":"command","command":"other"}}"#.to_vec());
    let changed = status(&next, Flavor::Sh).unwrap();
    assert_eq!(changed.state, State::Changed);
    assert!(!changed.ours);
    assert_eq!(changed.previous.as_deref(), Some("other"));
    let undo = uninstall(&next, Flavor::Sh).unwrap();
    assert!(!undo.backup);
    assert_eq!(written(&undo, SETTINGS), None);
    assert_eq!(undo.steps.len(), 2);
    // Setting up again keeps the new command running.
    let again = install(&next, Flavor::Sh).unwrap();
    assert!(
        written(&again, "agent-monitor-statusline.sh")
            .unwrap()
            .contains("p='other'")
    );
}

#[test]
fn a_file_that_is_not_json_is_never_written() {
    for text in ["{ \"a\": 1, // note\n}", "[1]", "nul"] {
        let before = found(Some(text));
        assert_eq!(status(&before, Flavor::Sh).unwrap().state, State::Invalid);
        assert_eq!(
            install(&before, Flavor::Sh),
            Err(SetupError::InvalidSettings)
        );
        assert_eq!(
            uninstall(&before, Flavor::Sh),
            Err(SetupError::InvalidSettings)
        );
    }
    let mut big = found(None);
    big.settings_unreadable = true;
    assert_eq!(status(&big, Flavor::Sh).unwrap().state, State::Invalid);
    assert_eq!(install(&big, Flavor::Sh), Err(SetupError::TooLarge));
    assert_eq!(
        uninstall(&found(Some("{}")), Flavor::Sh),
        Err(SetupError::NotInstalled)
    );
}

#[test]
fn windows_layout_and_commands() {
    let mut before = found(Some("{\r\n\t\"theme\": \"dark\"\r\n}\r\n"));
    before.dir = r"C:\Users\김 dev\.claude".into();
    let plan = install(&before, Flavor::PowerShell).unwrap();
    let settings = written(&plan, SETTINGS).unwrap();
    assert!(
        settings.starts_with("{\r\n\t\"theme\": \"dark\",\r\n\t\"statusLine\": {\r\n\t\t\"type\""),
        "{settings:?}"
    );
    assert!(settings.contains(
        r#""powershell -NoProfile -ExecutionPolicy Bypass -File 'C:/Users/김 dev/.claude/agent-monitor-statusline.ps1'""#
    ));
    let Some(Step::Write(name, script)) = plan.steps.first() else {
        panic!("the script comes first")
    };
    assert_eq!(name, "agent-monitor-statusline.ps1");
    assert!(script.starts_with(&[0xEF, 0xBB, 0xBF]), "a byte order mark");
    let script = std::str::from_utf8(&script[3..]).unwrap();
    assert!(script.contains(r"$folder = 'C:\Users\김 dev\.claude\agent-monitor'"));
    assert_eq!(scripts::ps_quote("it's ‘x’"), "'it''s ‘‘x’’'");
    assert_eq!(
        status(&before, Flavor::PowerShell).unwrap().settings,
        r"C:\Users\김 dev\.claude\settings.json"
    );

    before.dir = r"C:\Users\O'Brien\.claude".into();
    assert_eq!(
        install(&before, Flavor::PowerShell),
        Err(SetupError::UnsupportedPath)
    );
}

struct TempDir(PathBuf);

impl TempDir {
    fn new(name: &str) -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path =
            std::env::temp_dir().join(format!("am-setup-{name}-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&path).unwrap();
        TempDir(path)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn read(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap()
}

#[test]
fn local_files_round_trip_and_refuse_a_file_changed_meanwhile() {
    let temp = TempDir::new("local");
    let dir = temp.0.join(".claude");
    let text = "{\n  \"statusLine\": {\n    \"type\": \"command\",\n    \"command\": \"echo hi\",\n    \"padding\": 2\n  }\n}\n";
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(SETTINGS), text).unwrap();
    let name = Flavor::Sh.script_name();

    let before = local::probe(&dir, name).unwrap();
    let plan = install(&before, Flavor::Sh).unwrap();
    std::fs::write(dir.join(SETTINGS), "{}").unwrap();
    assert_eq!(
        local::apply(&dir, &before, &plan),
        Err(SetupError::ChangedMeanwhile)
    );
    std::fs::write(dir.join(SETTINGS), text).unwrap();
    local::apply(&dir, &before, &plan).unwrap();
    assert_eq!(read(&dir.join(BACKUP)), text);
    assert!(dir.join(name).is_file());
    assert!(!dir.join("settings.json.dachsterm-tmp").exists());

    let next = local::probe(&dir, name).unwrap();
    assert_eq!(status(&next, Flavor::Sh).unwrap().state, State::Installed);
    local::apply(&dir, &next, &uninstall(&next, Flavor::Sh).unwrap()).unwrap();
    assert_eq!(read(&dir.join(SETTINGS)), text);
    assert!(!dir.join(name).exists());
    assert!(!dir.join(RECORD).exists());
}

/// The PowerShell script as Windows runs it with only Git's `mingw64\bin` on PATH, the way a
/// portable Git is often set up: the earlier command, written for Git Bash, still runs in Git Bash
/// and not in PowerShell.
#[cfg(windows)]
#[test]
fn the_powershell_script_finds_git_bash_from_mingw64_bin() {
    use std::io::Write;
    use std::process::{Command, Stdio};

    // `<Git>/mingw64/libexec/git-core`, in an installed Git and a portable one alike.
    let exec = Command::new("git").arg("--exec-path").output().unwrap();
    let exec = PathBuf::from(String::from_utf8(exec.stdout).unwrap().trim());
    let mingw_bin = exec.parent().unwrap().parent().unwrap().join("bin");
    assert!(mingw_bin.join("git.exe").is_file(), "{mingw_bin:?}");
    let system = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32");
    let powershell = system.join(r"WindowsPowerShell\v1.0\powershell.exe");

    let temp = TempDir::new("ps");
    let dir = temp.0.join(".claude");
    std::fs::create_dir_all(&dir).unwrap();
    let script = dir.join(Flavor::PowerShell.script_name());
    let previous = r#"echo "bash:${BASH_VERSION:-none}""#;
    std::fs::write(
        &script,
        Flavor::PowerShell.script(dir.to_str().unwrap(), Some(previous)),
    )
    .unwrap();

    let path = std::env::join_paths([mingw_bin.as_path(), system.as_path()]).unwrap();
    let mut child = Command::new(&powershell)
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(&script)
        .env("PATH", path)
        .env_remove("CLAUDE_CODE_GIT_BASH_PATH")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let input = r#"{"session_id":"ps-1","model":{"display_name":"m"}}"#;
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    let output = child.wait_with_output().unwrap();
    let printed = String::from_utf8(output.stdout).unwrap();
    // PowerShell would print `bash:` with nothing after it, or fail on `:-`.
    assert!(
        printed.starts_with("bash:") && printed[5..].starts_with(|c: char| c.is_ascii_digit()),
        "{printed:?}"
    );
    assert_eq!(read(&dir.join("agent-monitor").join("ps-1.json")), input);
}

#[cfg(unix)]
mod sh {
    use super::*;
    use std::io::Write;
    use std::process::{Command, Stdio};

    const N: &str = "nonce1234";

    /// `/bin/sh`, and `dash` where it is installed: the shell of Debian and Ubuntu, WSL's usual
    /// distributions, which has none of bash's extras.
    fn shells() -> Vec<&'static str> {
        let mut shells = vec!["/bin/sh"];
        for dash in ["/bin/dash", "/usr/bin/dash"] {
            if Path::new(dash).is_file() {
                shells.push(dash);
                break;
            }
        }
        shells
    }

    fn run_in(program: &str, script: &str, dir: &Path) -> Vec<u8> {
        let mut child = Command::new(program)
            .arg("-s")
            .env("CLAUDE_CONFIG_DIR", dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(script.as_bytes())
            .unwrap();
        child.wait_with_output().unwrap().stdout
    }

    fn run(script: &str, dir: &Path) -> Vec<u8> {
        run_in("/bin/sh", script, dir)
    }

    fn probe(dir: &Path) -> Found {
        let output = run(&shell::probe_script(N, Flavor::Sh.script_name()), dir);
        shell::parse_probe(&output, N).unwrap()
    }

    fn apply(dir: &Path, found: &Found, plan: &Plan) -> Result<(), SetupError> {
        shell::parse_apply(&run(&shell::apply_script(N, found, plan), dir), N)
    }

    #[test]
    fn the_scripts_set_up_run_the_earlier_command_and_undo() {
        for program in shells() {
            set_up_run_and_undo(program);
        }
    }

    fn set_up_run_and_undo(program: &str) {
        let run = |script: &str, dir: &Path| run_in(program, script, dir);
        let probe = |dir: &Path| {
            let output = run(&shell::probe_script(N, Flavor::Sh.script_name()), dir);
            shell::parse_probe(&output, N).unwrap()
        };
        let apply = |dir: &Path, found: &Found, plan: &Plan| {
            shell::parse_apply(&run(&shell::apply_script(N, found, plan), dir), N)
        };
        let temp = TempDir::new("sh");
        let dir = temp.0.join("it's .claude");
        std::fs::create_dir_all(&dir).unwrap();
        let heard = temp.0.join("heard");
        let previous = format!(
            "cat > {}; echo PREVIOUS-OUT",
            crate::protocol::sh_quote(heard.to_str().unwrap())
        );
        let text = format!(
            "{{\n  \"statusLine\": {{\n    \"type\": \"command\",\n    \"command\": {},\n    \"padding\": 2\n  }},\n  \"theme\": \"dark\"\n}}\n",
            serde_json::to_string(&previous).unwrap()
        );
        std::fs::write(dir.join(SETTINGS), &text).unwrap();
        std::fs::write(dir.join(".credentials.json"), "secret").unwrap();

        let before = probe(&dir);
        assert_eq!(before.dir, dir.to_str().unwrap());
        assert!(before.stamp.is_some());
        assert!(!before.script);
        let plan = install(&before, Flavor::Sh).unwrap();
        // A change between reading and writing stops the write.
        std::fs::write(dir.join(SETTINGS), "{}\n").unwrap();
        assert_eq!(
            apply(&dir, &before, &plan),
            Err(SetupError::ChangedMeanwhile)
        );
        std::fs::write(dir.join(SETTINGS), &text).unwrap();
        apply(&dir, &before, &plan).unwrap();
        assert_eq!(read(&dir.join(BACKUP)), text);
        assert_eq!(read(&dir.join(".credentials.json")), "secret");

        let next = probe(&dir);
        let installed = status(&next, Flavor::Sh).unwrap();
        assert_eq!(installed.state, State::Installed);
        assert_eq!(installed.previous.as_deref(), Some(previous.as_str()));

        // Claude Code runs `statusLine.command` with the JSON on standard input.
        let json = r#"{"session_id":"abc-123","model":{"display_name":"Opus"},"rate_limits":{"five_hour":{"used_percentage":12}}}"#;
        let mut child = Command::new(program)
            .arg("-c")
            .arg(&installed.command)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(json.as_bytes())
            .unwrap();
        let shown = child.wait_with_output().unwrap();
        assert!(shown.status.success());
        assert_eq!(String::from_utf8_lossy(&shown.stdout), "PREVIOUS-OUT\n");
        assert_eq!(read(&heard), format!("{json}\n"));
        let saved = read(&dir.join("agent-monitor").join("abc-123.json"));
        assert_eq!(saved, format!("{json}\n"));
        assert!(
            crate::statusline::parse(saved.as_bytes())
                .unwrap()
                .five_hour
                .is_some()
        );

        let undo = uninstall(&next, Flavor::Sh).unwrap();
        apply(&dir, &next, &undo).unwrap();
        assert_eq!(read(&dir.join(SETTINGS)), text);
        assert!(!dir.join(Flavor::Sh.script_name()).exists());
        assert!(!dir.join(RECORD).exists());
        assert_eq!(
            status(&probe(&dir), Flavor::Sh).unwrap().state,
            State::NotInstalled
        );
    }

    #[test]
    fn without_an_earlier_command_the_model_name_shows() {
        let temp = TempDir::new("sh-plain");
        let dir = temp.0.join(".claude");
        let before = probe(&dir);
        assert_eq!(before.settings, None);
        apply(&dir, &before, &install(&before, Flavor::Sh).unwrap()).unwrap();
        let command = status(&probe(&dir), Flavor::Sh).unwrap().command;
        let mut child = Command::new("/bin/sh")
            .arg("-c")
            .arg(&command)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(br#"{"session_id":"s1","model":{"display_name":"Sonnet"}}"#)
            .unwrap();
        let shown = child.wait_with_output().unwrap();
        assert_eq!(String::from_utf8_lossy(&shown.stdout), "Sonnet\n");
        assert!(dir.join("agent-monitor/s1.json").is_file());
    }

    #[test]
    fn a_linked_settings_file_stays_a_link() {
        let temp = TempDir::new("sh-link");
        let dir = temp.0.join(".claude");
        std::fs::create_dir_all(&dir).unwrap();
        let real = temp.0.join("dotfiles-settings.json");
        std::fs::write(&real, "{}\n").unwrap();
        std::os::unix::fs::symlink(&real, dir.join(SETTINGS)).unwrap();
        let before = probe(&dir);
        apply(&dir, &before, &install(&before, Flavor::Sh).unwrap()).unwrap();
        assert!(
            std::fs::symlink_metadata(dir.join(SETTINGS))
                .unwrap()
                .file_type()
                .is_symlink()
        );
        assert!(read(&real).contains("statusLine"));
        // Directly, too.
        let next = local::probe(&dir, Flavor::Sh.script_name()).unwrap();
        local::apply(&dir, &next, &uninstall(&next, Flavor::Sh).unwrap()).unwrap();
        assert!(
            std::fs::symlink_metadata(dir.join(SETTINGS))
                .unwrap()
                .file_type()
                .is_symlink()
        );
        assert_eq!(read(&real), "{}\n");
    }
}

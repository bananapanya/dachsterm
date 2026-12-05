//! The commands of the status hooks. Each prints the hook's JSON output with one OSC 777 report as
//! `terminalSequence`, which Claude Code writes to the terminal. They need no tool beyond the shell:
//! Windows PowerShell 5.1 on Windows, and a POSIX `sh` elsewhere (macOS's bash 3.2, dash, BusyBox).
//! Claude Code on Windows runs a hook with Git Bash unless the hook names `"shell": "powershell"`,
//! and Git Bash may be missing, so the Windows hooks name it ([`shell`]). The text is ASCII only, so
//! no code page can change it on the way.

use super::super::Flavor;

/// Ends every command the app writes, as a comment both shells skip. Setting up knows the app's own
/// hooks by it, and undoing removes only those.
pub const MARK: &str = "#dachsterm-status-hook";

/// What a hook reports.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Report {
    /// `OSC 777;DachsTerm;status;<state>`: working, blocked, done or error.
    Status(&'static str),
    /// `OSC 777;DachsTerm;agent;session;claude;<session id>`, from the input's `session_id`.
    Session,
    /// `OSC 777;DachsTerm;agent;start|stop;<agent id>;<agent type>`, from the input. A plugin
    /// agent's type has a `:`, which a report may not carry; it becomes `/`.
    Subagent(&'static str),
}

/// The `shell` field of a hook: PowerShell for the Windows commands, the default `sh` otherwise.
pub fn shell(flavor: Flavor) -> Option<&'static str> {
    match flavor {
        Flavor::Sh => None,
        Flavor::PowerShell => Some("powershell"),
    }
}

pub fn command(flavor: Flavor, report: Report) -> String {
    let body = match flavor {
        Flavor::Sh => sh(report),
        Flavor::PowerShell => powershell(report),
    };
    format!("{body} {MARK}")
}

/// A string field of the hook's input JSON in `sh`, keeping only characters a report may carry.
fn sh_field(key: &str, characters: &str) -> String {
    format!(r#"$(printf '%s\n' "$i" | sed -n 's/.*"{key}" *: *"\([{characters}]*\)".*/\1/p')"#)
}

/// The JSON's backslashes are only ever in `%s` arguments: `printf` reads escapes in its format, and
/// bash 4.2 and later (`/bin/sh` on some Linux distributions) turns `\\u001b` there into the raw
/// character, which is not valid JSON.
fn sh(report: Report) -> String {
    const START: &str = r#"{"terminalSequence":"\u001b]777;DachsTerm;"#;
    const END: &str = r#"\u0007"}"#;
    match report {
        Report::Status(state) => format!("printf '%s' '{START}status;{state}{END}'"),
        Report::Session => format!(
            r#"i=$(cat); s={}; if [ -n "$s" ]; then printf '%s%s%s' '{START}agent;session;claude;' "$s" '{END}'; fi"#,
            sh_field("session_id", "0-9A-Fa-f-")
        ),
        Report::Subagent(action) => format!(
            r#"i=$(cat); a={}; t={}; t=$(printf '%s' "$t" | tr : /); printf '%s%s;%s%s' '{START}agent;{action};' "$a" "$t" '{END}'"#,
            sh_field("agent_id", "A-Za-z0-9_.+-"),
            sh_field("agent_type", "A-Za-z0-9_.:+-"),
        ),
    }
}

/// A string field of the hook's input JSON in PowerShell, as `$<var>`, empty when it is missing.
fn ps_field(var: &str, key: &str, characters: &str) -> String {
    format!(r#"${var}='';if($i -match '"{key}"\s*:\s*"([{characters}]*)"'){{${var}=$Matches[1]}};"#)
}

/// The output is written with `[Console]::Out.Write`, which adds no line break and no byte order mark.
fn powershell(report: Report) -> String {
    let write = |parts: &str| {
        format!(
            r#"[Console]::Out.Write('{{"terminalSequence":"\u001b]777;DachsTerm;{parts}\u0007"}}')"#
        )
    };
    match report {
        Report::Status(state) => write(&format!("status;{state}")),
        Report::Session => format!(
            "$i=[Console]::In.ReadToEnd();{}if($s){{{}}}",
            ps_field("s", "session_id", "0-9A-Fa-f-"),
            write("agent;session;claude;'+$s+'")
        ),
        Report::Subagent(action) => format!(
            "$i=[Console]::In.ReadToEnd();{}{}$t=$t -replace ':','/';{}",
            ps_field("a", "agent_id", "A-Za-z0-9_.+-"),
            ps_field("t", "agent_type", "A-Za-z0-9_.:+-"),
            write(&format!("agent;{action};'+$a+';'+$t+'"))
        ),
    }
}

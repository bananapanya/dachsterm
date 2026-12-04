//! The status line script the setup writes, and the `statusLine` command that runs it.
//!
//! The script saves the JSON Claude Code hands it as `agent-monitor/<session_id>.json` in the config
//! folder, then hands the same JSON to the status line command that was set before and prints what
//! that command prints. With no earlier command it prints the model name.

use super::SetupError;
use crate::protocol::sh_quote;

/// Every file name the setup writes starts with this. A command naming it is this setup's own (or the
/// hand-written one from the user guide) and is never run from inside the script.
pub const SCRIPT_STEM: &str = "agent-monitor-statusline";

/// How the machine runs the status line: `sh` on macOS, Linux and WSL, PowerShell on Windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Flavor {
    Sh,
    PowerShell,
}

impl Flavor {
    pub fn script_name(self) -> &'static str {
        match self {
            Flavor::Sh => "agent-monitor-statusline.sh",
            Flavor::PowerShell => "agent-monitor-statusline.ps1",
        }
    }

    /// A path in the folder, written the way the machine writes paths.
    pub fn join(self, dir: &str, name: &str) -> String {
        let sep = match self {
            Flavor::Sh => '/',
            Flavor::PowerShell => '\\',
        };
        format!("{}{sep}{name}", dir.trim_end_matches(sep))
    }

    /// The `statusLine.command` that runs the script in `dir`.
    ///
    /// On Windows Claude Code runs the command through Git Bash when it is installed and through
    /// PowerShell otherwise: forward slashes and single quotes read the same in both, and a single
    /// quote inside the path could not be written for both.
    pub fn command(self, dir: &str) -> Result<String, SetupError> {
        let script = self.join(dir, self.script_name());
        match self {
            Flavor::Sh => Ok(format!("/bin/sh {}", sh_quote(&script))),
            Flavor::PowerShell => {
                let path = script.replace('\\', "/");
                if path.chars().any(|c| is_ps_quote(c) || c.is_control()) {
                    return Err(SetupError::UnsupportedPath);
                }
                Ok(format!(
                    "powershell -NoProfile -ExecutionPolicy Bypass -File '{path}'"
                ))
            }
        }
    }

    /// The script's bytes. `previous` is the command to run after saving.
    pub fn script(self, dir: &str, previous: Option<&str>) -> Vec<u8> {
        let folder = self.join(dir, "agent-monitor");
        match self {
            Flavor::Sh => sh_script(&folder, previous).into_bytes(),
            Flavor::PowerShell => {
                // Windows PowerShell 5.1 reads a script without a byte order mark in the ANSI code
                // page, which would garble a non-ASCII user folder or command.
                let mut bytes = vec![0xEF, 0xBB, 0xBF];
                bytes.extend(ps_script(&folder, previous).into_bytes());
                bytes
            }
        }
    }
}

/// Whether a status line command is this setup's own script, or the user guide's script of the
/// same name. Running it from the script would run the script again.
pub fn is_own(command: &str) -> bool {
    command.contains(SCRIPT_STEM)
}

fn sh_script(folder: &str, previous: Option<&str>) -> String {
    format!(
        r#"#!/bin/sh
# Written by DachsTerm's session monitor: saves the JSON Claude Code hands the status line where
# the monitor reads it, then runs the status line command set before this one. Undo it from the
# monitor's menu, which also puts the earlier command back.
i=$(cat)
d={folder}
p={previous}
s=$(printf '%s\n' "$i" | sed -n 's/.*"session_id" *: *"\([A-Za-z0-9-]*\)".*/\1/p' | head -n 1)
if [ -n "$s" ] && mkdir -p "$d" 2>/dev/null; then
  printf '%s\n' "$i" > "$d/$s.json.$$.tmp" && mv -f "$d/$s.json.$$.tmp" "$d/$s.json"
fi
if [ -n "$p" ]; then
  printf '%s\n' "$i" | /bin/sh -c "$p"
else
  printf '%s\n' "$i" | sed -n 's/.*"display_name" *: *"\([^"]*\)".*/\1/p' | head -n 1
fi
"#,
        folder = sh_quote(folder),
        previous = sh_quote(previous.unwrap_or("")),
    )
}

/// PowerShell reads these as single quotes too.
fn is_ps_quote(c: char) -> bool {
    matches!(c, '\'' | '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}')
}

/// A PowerShell single-quoted string that reads back as exactly `text`.
pub(super) fn ps_quote(text: &str) -> String {
    let mut out = String::from("'");
    for c in text.chars() {
        if is_ps_quote(c) {
            out.push(c);
        }
        out.push(c);
    }
    out.push('\'');
    out
}

/// The bytes go through untouched: reading and writing text would re-encode them in the console's
/// code page. The earlier command runs in the shell Claude Code would have used: Git Bash when
/// Claude Code finds it, PowerShell otherwise.
fn ps_script(folder: &str, previous: Option<&str>) -> String {
    format!(
        r#"# Written by DachsTerm's session monitor: saves the JSON Claude Code hands the status line where
# the monitor reads it, then runs the status line command set before this one. Undo it from the
# monitor's menu, which also puts the earlier command back.
$ErrorActionPreference = 'Stop'
$folder = {folder}
$previous = {previous}
$buffer = New-Object System.IO.MemoryStream
[Console]::OpenStandardInput().CopyTo($buffer)
$bytes = $buffer.ToArray()
$text = [Text.Encoding]::UTF8.GetString($bytes)
$out = [Console]::OpenStandardOutput()
try {{
  if ($text -match '"session_id"\s*:\s*"([A-Za-z0-9-]+)"') {{
    [IO.Directory]::CreateDirectory($folder) | Out-Null
    $file = Join-Path $folder ($Matches[1] + '.json')
    $temp = "$file.$PID.tmp"
    [IO.File]::WriteAllBytes($temp, $bytes)
    Move-Item -Force -LiteralPath $temp -Destination $file
  }}
}} catch {{}}
if (-not $previous) {{
  if ($text -match '"display_name"\s*:\s*"([^"]*)"') {{
    $line = [Text.Encoding]::UTF8.GetBytes($Matches[1] + "`n")
    $out.Write($line, 0, $line.Length)
  }}
  exit 0
}}
$bash = $env:CLAUDE_CODE_GIT_BASH_PATH
if (-not $bash) {{
  $git = Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  # git.exe is in cmd\ of an installed Git, but in mingw64\bin\ when a portable Git is on PATH.
  $dir = if ($git) {{ Split-Path $git.Source }} else {{ '' }}
  foreach ($up in 1..2) {{
    $dir = if ($dir) {{ Split-Path $dir }} else {{ '' }}
    if (-not $dir) {{ break }}
    $found = Join-Path $dir 'bin\bash.exe'
    if (Test-Path -LiteralPath $found -PathType Leaf) {{ $bash = $found; break }}
  }}
}}
$start = New-Object System.Diagnostics.ProcessStartInfo
if ($bash -and (Test-Path -LiteralPath $bash -PathType Leaf)) {{
  $start.FileName = $bash
  $start.Arguments = '-c "' + (($previous -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
}} else {{
  $start.FileName = Join-Path $PSHOME 'powershell.exe'
  $start.Arguments = '-NoProfile -NonInteractive -EncodedCommand ' + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($previous))
}}
$start.UseShellExecute = $false
$start.RedirectStandardInput = $true
$start.RedirectStandardOutput = $true
$process = [Diagnostics.Process]::Start($start)
$copy = $process.StandardOutput.BaseStream.CopyToAsync($out)
try {{
  $process.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
  $process.StandardInput.Close()
}} catch {{}}
$copy.Wait()
$process.WaitForExit()
exit $process.ExitCode
"#,
        folder = ps_quote(folder),
        previous = ps_quote(previous.unwrap_or("")),
    )
}

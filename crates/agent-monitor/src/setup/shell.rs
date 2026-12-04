//! The setup through POSIX `sh`: this Mac, WSL distributions and SSH servers. Both scripts are sent
//! on standard input (`sh -s`), so a large `settings.json` never lands on a command line.

use super::{BACKUP, Found, Plan, RECORD, SETTINGS, SETTINGS_MAX, SetupError, Step};
use crate::protocol::{frames, sh_quote};

/// Reads the folder: its path, `settings.json` with a checksum to write against, the record, and
/// whether the script is there. Nothing else in the folder is opened.
const PROBE: &str = r#"H="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
e() { printf '\n@@%s\n' "$N"; }
z() { wc -c < "$1" 2>/dev/null | tr -d ' '; }
printf '@@H\n%s' "$H"; e
f="$H/$F"
if [ -f "$f" ]; then
  n=$(z "$f")
  if [ -n "$n" ] && [ "$n" -le "$M" ]; then printf '@@S %s\n' "$(cksum < "$f")"; cat "$f"; e
  else printf '@@B\n'; e; fi
elif [ -e "$f" ]; then printf '@@B\n'; e
fi
r="$H/$R"
if [ -f "$r" ] && [ "$(z "$r")" -le "$M" ]; then printf '@@P\n'; cat "$r"; e; fi
if [ -f "$H/$X" ]; then printf '@@X\n'; e; fi
"#;

/// `w <path>` writes standard input to the path through a temporary file and a rename, keeping the
/// file's mode. A symbolic link (a settings file kept with other dotfiles) is written through.
const APPLY: &str = r#"r() { printf '@@%s %s\n' "$1" "$N"; exit 0; }
w() {
  if [ -L "$1" ]; then cat > "$1"; return; fi
  t="$1.dachsterm-tmp"
  rm -f "$t"
  if [ -f "$1" ]; then cp -p "$1" "$t" || return 1; fi
  cat > "$t" && mv -f "$t" "$1"
}
"#;

fn valid_nonce(nonce: &str) -> bool {
    nonce.len() >= 8 && nonce.bytes().all(|b| b.is_ascii_alphanumeric())
}

pub fn probe_script(nonce: &str, script_name: &str) -> String {
    assert!(valid_nonce(nonce));
    format!(
        "N={nonce}\nM={SETTINGS_MAX}\nF={}\nR={}\nX={}\n{PROBE}",
        sh_quote(SETTINGS),
        sh_quote(RECORD),
        sh_quote(script_name)
    )
}

pub fn parse_probe(output: &[u8], nonce: &str) -> Result<Found, SetupError> {
    let mut found = Found::default();
    let mut dir = None;
    for frame in frames(output, nonce).map_err(|_| SetupError::ReadFailed)? {
        match frame.tag {
            "H" => dir = Some(String::from_utf8_lossy(frame.body).into_owned()),
            "S" => {
                found.stamp = Some(frame.args.to_owned());
                found.settings = Some(frame.body.to_vec());
            }
            "B" => found.settings_unreadable = true,
            "P" => found.record = Some(frame.body.to_vec()),
            "X" => found.script = true,
            _ => {}
        }
    }
    found.dir = dir
        .filter(|dir| dir.starts_with('/'))
        .ok_or(SetupError::ReadFailed)?;
    Ok(found)
}

/// Carries out `plan` in the folder `found` was read from, if `settings.json` is still what was
/// read. Prints `@@OK`, `@@CHANGED` or `@@FAILED` with the nonce.
pub fn apply_script(nonce: &str, found: &Found, plan: &Plan) -> String {
    assert!(valid_nonce(nonce));
    let mut script = format!("N={nonce}\nH={}\n{APPLY}", sh_quote(&found.dir));
    script.push_str(&format!("f=\"$H\"/{}\n", sh_quote(SETTINGS)));
    match (&found.settings, &found.stamp) {
        (Some(_), Some(stamp)) => script.push_str(&format!(
            "[ -f \"$f\" ] && [ \"$(cksum < \"$f\")\" = {} ] || r CHANGED\n",
            sh_quote(stamp)
        )),
        _ => script.push_str("[ -e \"$f\" ] && r CHANGED\n"),
    }
    script.push_str("mkdir -p \"$H\" || r FAILED\n");
    if plan.backup {
        script.push_str(&format!(
            "cp -p \"$f\" \"$H\"/{} || r FAILED\n",
            sh_quote(BACKUP)
        ));
    }
    let end = format!("DACHSTERM_END_{nonce}");
    for step in &plan.steps {
        match step {
            Step::Write(name, bytes) => {
                let mut text = String::from_utf8_lossy(bytes).into_owned();
                if !text.ends_with('\n') {
                    text.push('\n');
                }
                script.push_str(&format!(
                    "w \"$H\"/{} <<'{end}' || r FAILED\n{text}{end}\n",
                    sh_quote(name)
                ));
            }
            Step::Remove(name) => {
                script.push_str(&format!("rm -f \"$H\"/{} || r FAILED\n", sh_quote(name)));
            }
        }
    }
    script.push_str("r OK\n");
    script
}

pub fn parse_apply(output: &[u8], nonce: &str) -> Result<(), SetupError> {
    let text = String::from_utf8_lossy(output);
    for line in text.lines() {
        match line.strip_suffix(nonce).map(str::trim_end) {
            Some("@@OK") => return Ok(()),
            Some("@@CHANGED") => return Err(SetupError::ChangedMeanwhile),
            Some("@@FAILED") => return Err(SetupError::WriteFailed),
            _ => {}
        }
    }
    Err(SetupError::WriteFailed)
}

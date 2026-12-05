//! Only the usage numbers: the newest status line copies of a machine and the last usage record of
//! its newest Codex rollouts, with no session listed and no transcript read. For the usage limit
//! alerts that run while the monitor itself is closed.

use crate::codex::{CodexLimits, CodexStats};
use crate::discovery::{Discovery, RecentStatusline};
use crate::ended::ENDED_DAYS;
use crate::lines::LineReader;
use crate::monitor::{Limits, MachineMonitor};
use crate::protocol;
use crate::view::LastUsage;
use std::path::Path;

/// The last part of the poll's discovery script, which lists the same copies as `@@U` records.
/// Kept apart so that reading the numbers does not list sessions; a test holds the two the same.
const RECENT: &str = r#"H="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
e() { printf '\n@@%s\n' "$N"; }
b() { cat "$1" 2>/dev/null; e; }
z() { wc -c < "$1" 2>/dev/null | tr -d ' '; }
ls -t "$H"/agent-monitor/*.json 2>/dev/null | head -n 4 | while IFS= read -r l; do
  [ -f "$l" ] && [ "$(z "$l")" -lt 262144 ] || continue
  m=$(stat -c %Y "$l" 2>/dev/null || stat -f %m "$l" 2>/dev/null)
  case $m in ''|*[!0-9]*) continue;; esac
  printf '@@U %s %s\n' "$m" "$l"; b "$l"
done
"#;

/// The end of a rollout read for its last usage record.
pub const CODEX_TAIL: u64 = 256 * 1024;
/// A rollout just started has no usage record yet: the one before it is read then.
const CODEX_FILES: usize = 2;

/// After [`RECENT`], which sets `e` and `z`: `@@Q <size> <path>` and the end of each of the newest
/// rollouts written within the last days.
const CODEX: &str = r#"C="${CODEX_HOME:-$HOME/.codex}"
[ -d "$C/sessions" ] && find "$C/sessions" -mindepth 4 -maxdepth 4 -type f -name 'rollout-*.jsonl' -mtime -"$D" -exec ls -t {} + 2>/dev/null | head -n "$K" | while IFS= read -r t; do
  [ -f "$t" ] || continue
  printf '@@Q %s %s\n' "$(z "$t")" "$t"; tail -c "$B" "$t" 2>/dev/null; e
done
"#;

/// The script that prints a machine's newest status line copies and the ends of its newest Codex
/// rollouts, for [`parse_usage`].
pub fn usage_script(nonce: &str) -> String {
    assert!(nonce.len() >= 8 && nonce.bytes().all(|b| b.is_ascii_alphanumeric()));
    format!("N={nonce}\nD={ENDED_DAYS}\nK={CODEX_FILES}\nB={CODEX_TAIL}\n{RECENT}{CODEX}")
}

/// What one reading found: Claude Code's newest numbers and Codex's, each None when none was found.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Reading {
    pub claude: Option<LastUsage>,
    pub codex: Option<CodexLimits>,
}

/// The newest numbers in what [`usage_script`] printed.
pub fn parse_usage(output: &[u8], nonce: &str) -> Result<Reading, String> {
    let claude = newest(protocol::parse_discovery(output, nonce)?.recent);
    let codex = protocol::frames(output, nonce)?
        .into_iter()
        .filter(|frame| frame.tag == "Q")
        .find_map(|frame| {
            let size: u64 = frame.args.split_once(' ')?.0.parse().ok()?;
            codex_limits_in(frame.body, size > CODEX_TAIL)
        });
    Ok(Reading { claude, codex })
}

/// This PC's newest numbers, read in place (Windows, where no `sh` is assumed).
pub fn local_usage(claude: &Path) -> Option<LastUsage> {
    newest(crate::fs::recent(&claude.join("agent-monitor")))
}

/// This PC's newest Codex limits, read in place. `codex` is `~/.codex`.
pub fn local_codex(codex: &Path, now: i64) -> Option<CodexLimits> {
    crate::fs::codex_last_limits(codex, now, CODEX_FILES)
}

/// The last usage limits the records in `bytes` hold. `mid_file`: the bytes begin partway through
/// a line, which is passed over; a last line not yet ended is too.
pub(crate) fn codex_limits_in(bytes: &[u8], mid_file: bool) -> Option<CodexLimits> {
    let mut reader = if mid_file {
        LineReader::starting_mid_file()
    } else {
        LineReader::default()
    };
    let mut stats = CodexStats::default();
    reader.feed(bytes, |line| stats.record(line));
    stats.limits
}

/// The same choice the monitor makes: the newest copy that holds numbers.
fn newest(recent: Vec<RecentStatusline>) -> Option<LastUsage> {
    let mut monitor = MachineMonitor::default();
    monitor.plan(
        Discovery {
            recent,
            ..Discovery::default()
        },
        Limits::REMOTE,
        0,
    );
    monitor.last_usage().cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const NONCE: &str = "abcdef0123456789";

    fn copy(seconds: i64, session: &str, json: &str) -> String {
        format!("@@U {seconds} /h/.claude/agent-monitor/{session}.json\n{json}\n@@{NONCE}\n")
    }

    #[test]
    fn the_script_is_the_discovery_scripts_listing_of_copies() {
        let discover = protocol::discover_script(NONCE);
        let lines: Vec<&str> = RECENT.lines().collect();
        let (helpers, listing) = lines.split_at(4);
        assert!(discover.contains(&helpers.join("\n")));
        assert!(discover.contains(&listing.join("\n")));
        assert!(usage_script(NONCE).starts_with(&format!("N={NONCE}\n")));
    }

    #[test]
    fn the_newest_copy_with_numbers_counts() {
        let five =
            r#"{"rate_limits":{"five_hour":{"used_percentage":91.5,"resets_at":1796229000}}}"#;
        let older =
            r#"{"rate_limits":{"five_hour":{"used_percentage":40,"resets_at":1796229000}}}"#;
        let output = [
            copy(300, "c", r#"{"session_id":"c"}"#),
            copy(200, "b", five),
            copy(100, "a", older),
        ]
        .concat();
        let usage = parse_usage(output.as_bytes(), NONCE)
            .unwrap()
            .claude
            .unwrap();
        assert_eq!(usage.session, "b");
        assert_eq!(usage.at, 200_000);
        let window = usage.five_hour.unwrap();
        assert_eq!(window.used_percentage, 91.5);
        assert_eq!(window.resets_at, Some(1_796_229_000_000));
    }

    #[test]
    fn no_copy_or_no_numbers_is_nothing() {
        assert_eq!(parse_usage(b"", NONCE).unwrap(), Reading::default());
        let blank = copy(100, "a", r#"{"rate_limits":null}"#);
        assert_eq!(parse_usage(blank.as_bytes(), NONCE).unwrap().claude, None);
    }

    #[test]
    fn this_pcs_copies_are_read_in_place() {
        let home = std::env::temp_dir().join(format!("am-usage-{}", std::process::id()));
        let folder = home.join("agent-monitor");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(
            folder.join("s1.json"),
            r#"{"rate_limits":{"five_hour":{"used_percentage":100,"resets_at":1796229000}}}"#,
        )
        .unwrap();
        let usage = local_usage(&home).unwrap();
        assert_eq!(usage.session, "s1");
        assert_eq!(usage.five_hour.unwrap().used_percentage, 100.0);
        std::fs::remove_dir_all(&home).unwrap();
        assert_eq!(local_usage(&home), None);
    }

    /// A rollout's usage record, as Codex writes it.
    fn token_count(at: &str, used: f64) -> String {
        format!(
            r#"{{"timestamp":"{at}","type":"event_msg","payload":{{"type":"token_count","info":null,"rate_limits":{{"primary":{{"used_percent":{used},"window_minutes":300,"resets_at":1796229000}},"secondary":null}}}}}}"#
        )
    }

    fn rollout(size: usize, body: &str) -> String {
        format!("@@Q {size} /h/.codex/sessions/2026/12/05/rollout-x.jsonl\n{body}\n@@{NONCE}\n")
    }

    #[test]
    fn codex_limits_come_from_the_last_usage_record_of_the_newest_rollout_that_has_one() {
        let older = token_count("2026-12-05T08:00:00.000Z", 40.0);
        let last = token_count("2026-12-05T09:00:00.000Z", 92.0);
        let newest = r#"{"timestamp":"2026-12-05T09:30:00.000Z","type":"session_meta","payload":{"id":"x"}}"#;
        // The end of a large file begins mid-line; a record still being written is passed over.
        let tail =
            format!("pe\":\"event_msg\"}}\n{older}\n{last}\n{{\"timestamp\":\"2026-12-05T09:01");
        let output = [rollout(100, newest), rollout(9_000_000, &tail)].concat();
        let codex = parse_usage(output.as_bytes(), NONCE)
            .unwrap()
            .codex
            .unwrap();
        let window = codex.primary.unwrap();
        assert_eq!(window.used_percentage, 92.0);
        assert_eq!(window.window_minutes, Some(300));
        assert_eq!(window.resets_at, Some(1_796_229_000_000));
        assert_eq!(codex.secondary, None);
        assert!(usage_script(NONCE).contains("tail -c \"$B\""));
        // A rollout without limits gives none.
        let none = rollout(100, newest);
        assert_eq!(parse_usage(none.as_bytes(), NONCE).unwrap().codex, None);
    }

    #[test]
    fn this_pcs_codex_rollouts_are_read_in_place() {
        let home = std::env::temp_dir().join(format!("am-usage-codex-{}", std::process::id()));
        let day = home.join("sessions").join("2026").join("12").join("05");
        std::fs::create_dir_all(&day).unwrap();
        let id = "019a6f1e-7c2d-7b3e-8f4a-5b6c7d8e9f00";
        std::fs::write(
            day.join(format!("rollout-2026-12-05T10-00-00-{id}.jsonl")),
            format!("{}\n", token_count("2026-12-05T09:00:00.000Z", 55.0)),
        )
        .unwrap();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;
        let codex = local_codex(&home, now).unwrap();
        assert_eq!(codex.primary.unwrap().used_percentage, 55.0);
        // Rollouts not written within the last days are not read.
        assert_eq!(local_codex(&home, now + 30 * 86_400_000), None);
        std::fs::remove_dir_all(&home).unwrap();
        assert_eq!(local_codex(&home, now), None);
    }
}

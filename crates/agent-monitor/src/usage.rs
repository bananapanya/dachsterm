//! Only the usage numbers: the newest status line copies of a machine, with no session listed and
//! no transcript read. For the usage limit alerts that run while the monitor itself is closed.

use crate::discovery::{Discovery, RecentStatusline};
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

/// The script that prints a machine's newest status line copies, for [`parse_usage`].
pub fn usage_script(nonce: &str) -> String {
    assert!(nonce.len() >= 8 && nonce.bytes().all(|b| b.is_ascii_alphanumeric()));
    format!("N={nonce}\n{RECENT}")
}

/// The newest numbers in what [`usage_script`] printed.
pub fn parse_usage(output: &[u8], nonce: &str) -> Result<Option<LastUsage>, String> {
    Ok(newest(protocol::parse_discovery(output, nonce)?.recent))
}

/// This PC's newest numbers, read in place (Windows, where no `sh` is assumed).
pub fn local_usage(claude: &Path) -> Option<LastUsage> {
    newest(crate::fs::recent(&claude.join("agent-monitor")))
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
        let usage = parse_usage(output.as_bytes(), NONCE).unwrap().unwrap();
        assert_eq!(usage.session, "b");
        assert_eq!(usage.at, 200_000);
        let window = usage.five_hour.unwrap();
        assert_eq!(window.used_percentage, 91.5);
        assert_eq!(window.resets_at, Some(1_796_229_000_000));
    }

    #[test]
    fn no_copy_or_no_numbers_is_nothing() {
        assert_eq!(parse_usage(b"", NONCE).unwrap(), None);
        let blank = copy(100, "a", r#"{"rate_limits":null}"#);
        assert_eq!(parse_usage(blank.as_bytes(), NONCE).unwrap(), None);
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
}

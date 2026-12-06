//! The Codex parts of a poll: running sessions and the newest rollouts, in the same records as the
//! rest of the poll.
//!
//! A session runs while a process holds its writer lock, `thread-writer-locks/<id>.lock`, which
//! Codex takes with `flock` (Rust's `File::try_lock`) on Linux and macOS. Taking it here would
//! need `flock(1)`, which macOS lacks, and could stand in Codex's way, so the scripts only look:
//! on Linux `/proc/locks` lists every `flock` with its file's inode; elsewhere `lsof` lists the
//! processes that have the file open, which only the holder does. Where neither is there, a lock
//! counts as held while its rollout was written in the last ten minutes and a process named codex
//! runs. `lsof` names a file by the path it resolved, not the one it was asked about (on macOS the
//! temporary folder `/var/...` comes back as `/private/var/...`, and a linked `~/.codex` as where it
//! points), so its answer is matched by the lock's own name: it is only asked about these locks.

use crate::discovery::{Discovery, FoundCodex};
use crate::ended::{FoundEnded, Program};

pub(super) const DISCOVER: &str = r#"G=
C="${CODEX_HOME:-$HOME/.codex}"
e() { printf '\n@@%s\n' "$N"; }
z() { wc -c < "$1" 2>/dev/null | tr -d ' '; }
if [ -d "$C/thread-writer-locks" ]; then
  set --
  for l in "$C"/thread-writer-locks/*.lock; do [ -f "$l" ] && set -- "$@" "$l"; done
  q=; o=; P=0
  if [ -r /proc/locks ]; then P=1; q=$(grep FLOCK /proc/locks 2>/dev/null)
  elif [ $# -gt 0 ] && command -v lsof >/dev/null 2>&1; then P=2; o=$(lsof -Fpn -- "$@" 2>/dev/null)
  fi
  for l in "$@"; do
    i=${l##*/}; i=${i%.lock}
    case $i in ''|*[!0-9a-fA-F-]*) continue;; esac
    [ ${#i} -eq 36 ] || continue
    h=0
    case $P in
      1) n=$(stat -c %i "$l" 2>/dev/null); [ -n "$n" ] && case $q in *":$n "*) h=1;; esac;;
      2) case "$o
" in *"/$i.lock
"*) h=1;; esac;;
      *) h=2;;
    esac
    [ "$h" = 0 ] && continue
    k=
    case $P in
      1) k=$(printf '%s\n' "$q" | awk -v n=":$n " 'index($0, n) { for (i = 1; i <= NF; i++) if ($i == "FLOCK") { print $(i + 3); exit } }');;
      2) k=$(printf '%s\n' "$o" | awk -v f="/$i.lock" '/^p/ { p = substr($0, 2) } /^n/ && substr($0, length($0) - length(f) + 1) == f { print p; exit }');;
    esac
    case $k in ''|*[!0-9]*) k=;; esac
    for t in "$C"/sessions/*/*/*/rollout-*-"$i".jsonl; do
      [ -f "$t" ] || continue
      if [ "$h" = 2 ]; then
        [ -n "$(find "$t" -mmin -10 2>/dev/null)" ] && ps -A 2>/dev/null | grep -q '[c]odex' || continue
      fi
      printf '@@K %s %s %s\n' "$i" "$(z "$t")" "$t"; e
      [ -n "$k" ] && { printf '@@Q %s %s\n' "$i" "$k"; e; G="$G $k"; }
      [ -f "$C/session_index.jsonl" ] && { printf '@@N %s\n' "$i"; grep -F "\"$i\"" "$C/session_index.jsonl" 2>/dev/null | tail -n 1; e; }
    done
  done
fi
"#;

/// After the Claude Code part of the ended listing, which sets `D`, `K`, `B`, `W` and `e`: per
/// rollout `@@G <mtime> <path>` with its start unless known, `@@N <id>` with the thread's line in
/// the session index, and `@@F` with the folder of its first line as for Claude Code.
pub(super) const ENDED: &str = r#"C="${CODEX_HOME:-$HOME/.codex}"
[ -d "$C/sessions" ] && find "$C/sessions" -mindepth 4 -maxdepth 4 -type f -name 'rollout-*.jsonl' -mtime -"$D" -exec ls -t {} + 2>/dev/null | head -n "$K" | while IFS= read -r t; do
  [ -f "$t" ] || continue
  m=$(stat -c %Y "$t" 2>/dev/null || stat -f %m "$t" 2>/dev/null)
  case $m in ''|*[!0-9]*) continue;; esac
  printf '@@G %s %s\n' "$m" "$t"
  case $W in *"
$t
"*) ;; *) head -c "$B" "$t" 2>/dev/null;; esac
  e
  i=${t%.jsonl}; i=${i#"${i%????????????????????????????????????}"}
  [ -f "$C/session_index.jsonl" ] && { printf '@@N %s\n' "$i"; grep -F "\"$i\"" "$C/session_index.jsonl" 2>/dev/null | tail -n 1; e; }
  c=$(head -c "$B" "$t" 2>/dev/null | head -n 1 | sed -n 's/.*"cwd":"\([^"\\]*\)".*/\1/p')
  [ -n "$c" ] || continue
  d=0; [ -d "$c" ] && d=1
  printf '@@F %s\n%s' "$d" "$c"; e
done
"#;

/// The name a `@@N <id>` record gives the thread.
fn name(id: &str, body: &[u8]) -> Option<String> {
    crate::codex::index_names(body)
        .into_iter()
        .rev()
        .find(|(known, _)| known == id)
        .map(|(_, name)| name)
}

/// `K`, `N` and `Q` (`<id> <pid>`, the process holding the lock) records of the running sessions.
pub(super) fn discovery_record(discovery: &mut Discovery, tag: &str, args: &str, body: &[u8]) {
    match tag {
        "K" => {
            if let Some((id, rollout)) = super::sized(args)
                && crate::codex::session_of(&rollout.path) == Some(id)
            {
                discovery.codex.push(FoundCodex {
                    id: id.to_owned(),
                    rollout,
                    name: None,
                    pid: None,
                });
            }
        }
        "N" => {
            let id = args.trim();
            if let Some(session) = discovery.codex.iter_mut().rev().find(|s| s.id == id) {
                session.name = name(id, body);
            }
        }
        "Q" => {
            if let Some((id, pid)) = args.trim().split_once(' ')
                && let Some(session) = discovery.codex.iter_mut().rev().find(|s| s.id == id)
            {
                session.pid = pid.parse().ok();
            }
        }
        _ => {}
    }
}

/// `G` and `N` records of the ended listing.
pub(super) fn ended_record(
    list: &mut Vec<FoundEnded>,
    tag: &str,
    args: &str,
    body: &[u8],
) -> Option<()> {
    match tag {
        "G" => {
            let (seconds, path) = args.split_once(' ')?;
            let modified = seconds.parse::<i64>().ok()?.checked_mul(1000)?;
            let head = (!body.is_empty()).then(|| body.to_vec());
            list.push(FoundEnded::new(
                Program::Codex,
                path.to_owned(),
                modified,
                head,
            ));
        }
        "N" => {
            let id = args.trim();
            let file = list
                .iter_mut()
                .rev()
                .find(|f| f.program == Program::Codex && f.session() == Some(id))?;
            file.name = name(id, body);
        }
        _ => {}
    }
    Some(())
}

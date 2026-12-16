//! Reading a machine through POSIX `sh`: macOS here, WSL distributions and SSH servers. Two scripts
//! per poll: one lists sessions and file sizes, the other reads the requested byte ranges. Each
//! record is a header line `@@TAG args` and a body that ends at `\n@@<nonce>\n`, so a file that
//! changes while it is read cannot shift the records after it.

mod codex;

use crate::discovery::{
    Chunk, Discovery, FileStat, RECENT_STATUSLINES, ReadRequest, RecentStatusline, subagent_id,
};
use crate::ended::{ENDED_DAYS, ENDED_LISTED, FoundEnded, HEAD_MAX, Program};

/// Lists running sessions. Only `kill -0` and `/proc` decide whether a process runs; neither starts
/// anything. `.key` files beside the session files are never opened. Each running session's process
/// joins `$G`, the processes whose use [`crate::processes`] lists. One `wc` sizes all of a session's
/// subagents, as there can be a hundred and this runs every two seconds; its line with the total
/// names no file.
const DISCOVER: &str = r#"H="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
e() { printf '\n@@%s\n' "$N"; }
b() { cat "$1" 2>/dev/null; e; }
z() { wc -c < "$1" 2>/dev/null | tr -d ' '; }
for f in "$H"/sessions/*.json; do
  [ -f "$f" ] || continue
  p=${f##*/}; p=${p%.json}
  case $p in ''|*[!0-9]*) continue;; esac
  a=0; if kill -0 "$p" 2>/dev/null || [ -d "/proc/$p" ]; then a=1; fi
  [ "$a" = 1 ] || continue
  G="$G $p"
  printf '@@S\n'; b "$f"
  s=$(sed -n 's/.*"sessionId" *: *"\([A-Za-z0-9-]*\)".*/\1/p' "$f" | head -n 1)
  [ -n "$s" ] || continue
  for t in "$H"/projects/*/"$s".jsonl; do
    [ -f "$t" ] && { printf '@@T %s %s %s\n' "$s" "$(z "$t")" "$t"; e; }
  done
  for d in "$H"/projects/*/"$s"/subagents; do
    [ -d "$d" ] || continue
    for m in "$d"/agent-*.meta.json; do [ -f "$m" ] && { printf '@@M %s %s\n' "$s" "$m"; b "$m"; }; done
    wc -c "$d"/agent-*.jsonl 2>/dev/null | while read -r n t; do
      case $t in "$d"/agent-*) printf '@@A %s %s %s\n' "$s" "$n" "$t"; e;; esac
    done
  done
  l="$H/agent-monitor/$s.json"
  [ -f "$l" ] && [ "$(z "$l")" -lt 262144 ] && { printf '@@L %s\n' "$s"; b "$l"; }
done
ls -t "$H"/agent-monitor/*.json 2>/dev/null | head -n 4 | while IFS= read -r l; do
  [ -f "$l" ] && [ "$(z "$l")" -lt 262144 ] || continue
  m=$(stat -c %Y "$l" 2>/dev/null || stat -f %m "$l" 2>/dev/null)
  case $m in ''|*[!0-9]*) continue;; esac
  printf '@@U %s %s\n' "$m" "$l"; b "$l"
done
"#;

const READ: &str = r#"r() {
  if [ ! -f "$3" ]; then printf '@@R %s 0 %s\n' "$1" "$3"; printf '\n@@%s\n' "$N"; return; fi
  n=$(wc -c < "$3" | tr -d ' ')
  printf '@@R %s %s %s\n' "$1" "$n" "$3"
  if [ "$n" -gt "$1" ]; then tail -c +$(($1 + 1)) "$3" | head -c "$2"; fi
  printf '\n@@%s\n' "$N"
}
"#;

/// Lists the newest transcripts for the ended sessions: `@@X` says the list was asked for, then per
/// file `@@E <mtime> <path>` with the file's start unless `$W` holds the path, and `@@F <0|1>` with
/// the folder its start names and whether it exists. `ls -t` sorts what one `find` batch holds,
/// which is every file of a week short of thousands. The folder is taken with `sed` from the raw
/// JSON: a folder holding `"` or `\` is not matched, and the screen then does not know whether it
/// exists.
const ENDED: &str = r#"H="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
e() { printf '\n@@%s\n' "$N"; }
printf '@@X\n'; e
[ -d "$H/projects" ] && find "$H/projects" -mindepth 2 -maxdepth 2 -type f -name '*.jsonl' -mtime -"$D" -exec ls -t {} + 2>/dev/null | head -n "$K" | while IFS= read -r t; do
  [ -f "$t" ] || continue
  m=$(stat -c %Y "$t" 2>/dev/null || stat -f %m "$t" 2>/dev/null)
  case $m in ''|*[!0-9]*) continue;; esac
  printf '@@E %s %s\n' "$m" "$t"
  case $W in *"
$t
"*) ;; *) head -c "$B" "$t" 2>/dev/null;; esac
  e
  c=$(head -c "$B" "$t" 2>/dev/null | sed -n 's/.*"cwd":"\([^"\\]*\)".*/\1/p' | head -n 1)
  [ -n "$c" ] || continue
  d=0; [ -d "$c" ] && d=1
  printf '@@F %s\n%s' "$d" "$c"; e
done
"#;

/// The part of a poll that lists the ended sessions (see [`poll_script`]). `known` are the paths
/// whose start the caller has already.
fn ended_part(known: &[String]) -> String {
    let mut list = String::from("\n");
    for path in known {
        list.push_str(path);
        list.push('\n');
    }
    format!(
        "D={ENDED_DAYS}\nK={ENDED_LISTED}\nB={HEAD_MAX}\nW={}\n{ENDED}{}",
        sh_quote(&list),
        codex::ENDED
    )
}

/// The ended sessions' files in a poll's output, or None when the poll did not list them.
pub fn parse_ended(output: &[u8], nonce: &str) -> Result<Option<Vec<FoundEnded>>, String> {
    let mut found: Option<Vec<FoundEnded>> = None;
    for frame in frames(output, nonce)? {
        match (frame.tag, found.as_mut()) {
            ("X", _) => found = Some(Vec::new()),
            ("E", Some(list)) => {
                let Some((seconds, path)) = frame.args.split_once(' ') else {
                    continue;
                };
                let Some(modified) = seconds
                    .parse::<i64>()
                    .ok()
                    .and_then(|s| s.checked_mul(1000))
                else {
                    continue;
                };
                let head = (!frame.body.is_empty()).then(|| frame.body.to_vec());
                list.push(FoundEnded::new(
                    Program::Claude,
                    path.to_owned(),
                    modified,
                    head,
                ));
            }
            (tag @ ("G" | "N"), Some(list)) => {
                codex::ended_record(list, tag, frame.args, frame.body);
            }
            ("F", Some(list)) => {
                if let (Some(last), Ok(dir)) = (list.last_mut(), std::str::from_utf8(frame.body)) {
                    last.folder = Some((dir.to_owned(), frame.args.trim() == "1"));
                }
            }
            _ => {}
        }
    }
    Ok(found)
}

/// A shell word that the shell reads back as exactly `text`.
pub fn sh_quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}

fn valid_nonce(nonce: &str) -> bool {
    nonce.len() >= 8 && nonce.bytes().all(|b| b.is_ascii_alphanumeric())
}

pub fn discover_script(nonce: &str) -> String {
    assert!(valid_nonce(nonce));
    format!("N={nonce}\n{DISCOVER}")
}

pub fn read_script(nonce: &str, requests: &[ReadRequest]) -> String {
    assert!(valid_nonce(nonce));
    let mut script = format!("N={nonce}\n{READ}");
    for request in requests {
        script.push_str(&format!(
            "r {} {} {}\n",
            request.offset,
            request.max,
            sh_quote(&request.path)
        ));
    }
    script
}

/// Reads the ranges the last poll planned, then lists sessions, Codex's before Claude Code's:
/// one round trip per poll, and what the sessions' processes use. Both [`parse_chunks`] and
/// [`parse_discovery`] take its output. With
/// `ended`, the paths whose start the caller knows, it also lists the ended sessions' files for
/// [`parse_ended`].
pub fn poll_script(nonce: &str, requests: &[ReadRequest], ended: Option<&[String]>) -> String {
    let mut script = read_script(nonce, requests);
    if let Some(known) = ended {
        script.push_str(&ended_part(known));
    }
    script.push_str(codex::DISCOVER);
    script.push_str(DISCOVER);
    script.push_str(crate::processes::SCRIPT);
    script
}

pub(crate) struct Frame<'a> {
    pub tag: &'a str,
    pub args: &'a str,
    pub body: &'a [u8],
}

/// The records of a script's output. The setup scripts write the same records.
pub(crate) fn frames<'a>(output: &'a [u8], nonce: &str) -> Result<Vec<Frame<'a>>, String> {
    let end = format!("\n@@{nonce}\n");
    let mut out = Vec::new();
    // Anything a login file prints before the first record is not ours.
    let mut rest = match find(output, b"@@") {
        Some(start) => &output[start..],
        None => return Ok(out),
    };
    while !rest.is_empty() {
        let header_end = find(rest, b"\n").ok_or("record header without end")?;
        let header =
            std::str::from_utf8(&rest[2..header_end]).map_err(|_| "record header is not text")?;
        let after = &rest[header_end + 1..];
        let body_end = find(after, end.as_bytes()).ok_or("record without end mark")?;
        let (tag, args) = header.split_once(' ').unwrap_or((header, ""));
        out.push(Frame {
            tag,
            args,
            body: &after[..body_end],
        });
        rest = &after[body_end + end.len()..];
    }
    Ok(out)
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// `<session> <size> <path>`: the path is last because it may hold spaces.
fn sized(args: &str) -> Option<(&str, FileStat)> {
    let mut parts = args.splitn(3, ' ');
    let session = parts.next()?;
    let size = parts.next()?.parse().ok()?;
    let path = parts.next().filter(|p| !p.is_empty())?;
    Some((
        session,
        FileStat {
            path: path.to_owned(),
            size,
        },
    ))
}

pub fn parse_discovery(output: &[u8], nonce: &str) -> Result<Discovery, String> {
    let mut discovery = Discovery::default();
    for frame in frames(output, nonce)? {
        match frame.tag {
            "S" => {
                discovery.add_session_file(frame.body);
            }
            "T" => {
                if let Some((id, stat)) = sized(frame.args)
                    && let Some(session) = discovery.session_mut(id)
                {
                    session.transcript = Some(stat);
                }
            }
            "A" => {
                if let Some((id, stat)) = sized(frame.args)
                    && let Some(agent) = subagent_id(&stat.path).map(str::to_owned)
                    && let Some(session) = discovery.session_mut(id)
                {
                    session.subagent_mut(&agent).transcript = Some(stat);
                }
            }
            "M" => {
                if let Some((id, path)) = frame.args.split_once(' ')
                    && let Some(agent) = subagent_id(path).map(str::to_owned)
                    && let Some(session) = discovery.session_mut(id)
                {
                    session.subagent_mut(&agent).meta = Some(frame.body.to_vec());
                }
            }
            "L" => {
                if let Some(session) = discovery.session_mut(frame.args.trim()) {
                    session.statusline = Some(frame.body.to_vec());
                }
            }
            "U" => {
                if let Some(recent) = recent_statusline(frame.args, frame.body)
                    && discovery.recent.len() < RECENT_STATUSLINES
                {
                    discovery.recent.push(recent);
                }
            }
            "P" => discovery.processes = crate::processes::parse(frame.args, frame.body),
            tag @ ("K" | "N" | "Q") => {
                codex::discovery_record(&mut discovery, tag, frame.args, frame.body);
            }
            _ => {}
        }
    }
    Ok(discovery)
}

/// `<mtime seconds> <path>`; the session is the file name.
fn recent_statusline(args: &str, body: &[u8]) -> Option<RecentStatusline> {
    let (seconds, path) = args.split_once(' ')?;
    let seconds: i64 = seconds.parse().ok()?;
    let session = path.rsplit(['/', '\\']).next()?.strip_suffix(".json")?;
    Some(RecentStatusline {
        session: session.to_owned(),
        modified: seconds.checked_mul(1000)?,
        bytes: body.to_vec(),
    })
}

pub fn parse_chunks(output: &[u8], nonce: &str) -> Result<Vec<Chunk>, String> {
    let mut chunks = Vec::new();
    for frame in frames(output, nonce)? {
        if frame.tag != "R" {
            continue;
        }
        let mut parts = frame.args.splitn(3, ' ');
        let (Some(offset), Some(size), Some(path)) = (parts.next(), parts.next(), parts.next())
        else {
            return Err("bad read record".into());
        };
        let offset = offset.parse().map_err(|_| "bad read offset")?;
        let size = size.parse().map_err(|_| "bad read size")?;
        chunks.push(Chunk {
            path: path.to_owned(),
            offset,
            size,
            bytes: frame.body.to_vec(),
        });
    }
    Ok(chunks)
}

#[cfg(test)]
mod tests;

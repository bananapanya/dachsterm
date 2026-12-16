//! Reading this PC's files directly, for Windows where no `sh` is assumed.

use crate::discovery::{
    Chunk, Discovery, FileStat, FoundCodex, RECENT_STATUSLINES, ReadRequest, RecentStatusline,
    subagent_id,
};
use crate::ended::{ENDED_LISTED, ENDED_MS, FoundEnded, HEAD_MAX, Program, session_of};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, UNIX_EPOCH};

const STATUSLINE_MAX: u64 = 256 * 1024;

/// The project folders that hold each running session's files. A session's files stay where they
/// are, so every project is searched only for a session not found yet, and for all of them again
/// after [`SEARCH_AGAIN`], in case one went on in another folder.
#[derive(Default)]
pub struct Places {
    found: HashMap<String, Vec<PathBuf>>,
    searched: Option<Instant>,
}

const SEARCH_AGAIN: Duration = Duration::from_secs(30);

impl Places {
    fn forget_old(&mut self) {
        if self.searched.is_none_or(|at| at.elapsed() >= SEARCH_AGAIN) {
            self.found.clear();
            self.searched = Some(Instant::now());
        }
    }

    /// The folders of session `id`, searched for among `projects` when they are not known.
    fn of(&mut self, id: &str, projects: impl FnOnce() -> Vec<PathBuf>) -> Vec<PathBuf> {
        if let Some(known) = self.found.get(id) {
            return known.clone();
        }
        let mut holding = projects();
        holding.retain(|p| {
            p.join(format!("{id}.jsonl")).is_file() || p.join(id).join("subagents").is_dir()
        });
        if !holding.is_empty() {
            self.found.insert(id.to_owned(), holding.clone());
        }
        holding
    }
}

/// `claude` is `~/.claude`. `alive` decides from the session file whether its process still runs.
/// `places` is kept between calls.
pub fn discover(
    claude: &Path,
    alive: impl Fn(&crate::SessionFile) -> bool,
    places: &mut Places,
) -> Discovery {
    let mut discovery = Discovery::default();
    let Ok(entries) = fs::read_dir(claude.join("sessions")) else {
        return discovery;
    };
    places.forget_old();
    let projects = || -> Vec<PathBuf> {
        fs::read_dir(claude.join("projects"))
            .map(|dirs| dirs.flatten().map(|d| d.path()).collect())
            .unwrap_or_default()
    };
    for path in entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| is_session(p))
    {
        let Ok(bytes) = fs::read(&path) else { continue };
        let Some(session) = discovery.add_session_file(&bytes) else {
            continue;
        };
        if !alive(&session.file) {
            discovery.sessions.pop();
            continue;
        }
        let id = session.file.session_id.clone();
        for project in places.of(&id, projects) {
            let transcript = project.join(format!("{id}.jsonl"));
            if let Some(stat) = stat(&transcript) {
                session.transcript = Some(stat);
            }
            let Ok(agents) = fs::read_dir(project.join(&id).join("subagents")) else {
                continue;
            };
            for agent in agents.flatten() {
                let file = agent.path();
                let text = file.to_string_lossy().into_owned();
                let Some(agent_id) = subagent_id(&text).map(str::to_owned) else {
                    continue;
                };
                if text.ends_with(".meta.json") {
                    session.subagent_mut(&agent_id).meta = fs::read(&file).ok();
                } else {
                    session.subagent_mut(&agent_id).transcript = stat(&file);
                }
            }
        }
        let statusline = claude.join("agent-monitor").join(format!("{id}.json"));
        if stat(&statusline).is_some_and(|s| s.size < STATUSLINE_MAX) {
            session.statusline = fs::read(&statusline).ok();
        }
    }
    discovery.recent = recent(&claude.join("agent-monitor"));
    discovery
}

/// `<pid>.json` only; the `<pid>.<hex>.key` files beside them are never opened.
fn is_session(path: &Path) -> bool {
    path.extension().is_some_and(|e| e == "json")
        && path
            .file_stem()
            .and_then(|s| s.to_str())
            .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
}

/// Only the session files, for a caller that needs what each process says it is doing and not its
/// transcript. Unreadable files are left out, as `discover` counts but does not show them.
pub fn session_files(claude: &Path) -> Vec<crate::SessionFile> {
    let Ok(entries) = fs::read_dir(claude.join("sessions")) else {
        return Vec::new();
    };
    entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| is_session(p))
        .filter_map(|path| crate::session_file::parse(&fs::read(path).ok()?).ok())
        .collect()
}

/// The newest status line copies, newest first.
pub(crate) fn recent(folder: &Path) -> Vec<RecentStatusline> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut files: Vec<(i64, PathBuf)> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let meta = entry.metadata().ok().filter(|m| m.is_file())?;
            if path.extension().is_none_or(|e| e != "json") || meta.len() >= STATUSLINE_MAX {
                return None;
            }
            let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
            Some((modified.as_millis() as i64, path))
        })
        .collect();
    files.sort_by_key(|f| std::cmp::Reverse(f.0));
    files
        .into_iter()
        .take(RECENT_STATUSLINES)
        .filter_map(|(modified, path)| {
            Some(RecentStatusline {
                session: path.file_stem()?.to_str()?.to_owned(),
                modified,
                bytes: fs::read(&path).ok()?,
            })
        })
        .collect()
}

/// The newest transcripts in `<claude>/projects/*/`, written within the last days, newest first.
/// Only the start of each is read, and not at all for a path in `known`.
pub fn ended(claude: &Path, now: i64, known: &[String]) -> Vec<FoundEnded> {
    let Ok(projects) = fs::read_dir(claude.join("projects")) else {
        return Vec::new();
    };
    let files: Vec<(i64, PathBuf)> = projects
        .flatten()
        .filter_map(|project| fs::read_dir(project.path()).ok())
        .flat_map(|files| files.flatten())
        .filter_map(|entry| {
            let path = entry.path();
            session_of(path.to_str()?)?;
            let meta = entry.metadata().ok().filter(|m| m.is_file())?;
            let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
            let modified = modified.as_millis() as i64;
            (now - modified <= ENDED_MS).then_some((modified, path))
        })
        .collect();
    found(Program::Claude, files, known)
}

/// The newest of `files`, `(modified, path)`, with the start of each unless its path is `known`.
fn found(program: Program, mut files: Vec<(i64, PathBuf)>, known: &[String]) -> Vec<FoundEnded> {
    files.sort_by_key(|f| std::cmp::Reverse(f.0));
    files.truncate(ENDED_LISTED);
    files
        .into_iter()
        .map(|(modified, path)| {
            let path = path.to_string_lossy().into_owned();
            let head = (!known.contains(&path)).then(|| read_head(&path));
            FoundEnded::new(program, path, modified, head)
        })
        .collect()
}

/// Codex's rollouts, `<codex>/sessions/YYYY/MM/DD/rollout-*.jsonl`, with when each was written.
fn rollouts(codex: &Path) -> Vec<(i64, PathBuf)> {
    let dirs = |dir: &Path| -> Vec<PathBuf> {
        fs::read_dir(dir)
            .map(|e| {
                e.flatten()
                    .map(|e| e.path())
                    .filter(|p| p.is_dir())
                    .collect()
            })
            .unwrap_or_default()
    };
    let mut files = Vec::new();
    for year in dirs(&codex.join("sessions")) {
        for month in dirs(&year) {
            for day in dirs(&month) {
                let Ok(entries) = fs::read_dir(&day) else {
                    continue;
                };
                files.extend(entries.flatten().filter_map(|entry| {
                    let path = entry.path();
                    crate::codex::session_of(path.to_str()?)?;
                    let meta = entry.metadata().ok().filter(|m| m.is_file())?;
                    let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
                    Some((modified.as_millis() as i64, path))
                }));
            }
        }
    }
    files
}

/// The newest Codex rollouts written within the last days, as [`ended`] lists Claude Code's.
pub fn codex_ended(codex: &Path, now: i64, known: &[String]) -> Vec<FoundEnded> {
    let files: Vec<_> = rollouts(codex)
        .into_iter()
        .filter(|(modified, _)| now - modified <= ENDED_MS)
        .collect();
    let mut found = found(Program::Codex, files, known);
    let names = codex_names(codex);
    for file in &mut found {
        let id = file.session().map(str::to_owned);
        file.name = names
            .iter()
            .find(|(known, _)| Some(known) == id.as_ref())
            .map(|(_, name)| name.clone());
    }
    found
}

/// The end of the session index, where the threads used lately are.
const INDEX_TAIL: u64 = 256 * 1024;

fn codex_names(codex: &Path) -> Vec<(String, String)> {
    let Ok(mut file) = fs::File::open(codex.join("session_index.jsonl")) else {
        return Vec::new();
    };
    let size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut bytes = Vec::new();
    if file
        .seek(SeekFrom::Start(size.saturating_sub(INDEX_TAIL)))
        .is_ok()
    {
        let _ = file.read_to_end(&mut bytes);
    }
    crate::codex::index_names(&bytes)
}

/// Whether a process holds a Codex writer lock. Codex takes it with `File::try_lock` (`LockFileEx`
/// on Windows, `flock` elsewhere), so asking for a shared lock the same way fails while it is
/// held. A lock taken here is let go at once; Codex taking it in that moment would be told the
/// thread has a writer, as it is when two Codex processes open one thread.
pub fn writer_held(path: &Path) -> bool {
    let Ok(file) = fs::File::open(path) else {
        return false;
    };
    matches!(file.try_lock_shared(), Err(fs::TryLockError::WouldBlock))
}

/// A Codex session's rollout and when it was last written.
pub fn codex_rollout(codex: &Path, id: &str) -> Option<(PathBuf, i64)> {
    rollouts(codex)
        .into_iter()
        .find(|(_, path)| path.to_str().and_then(crate::codex::session_of) == Some(id))
        .map(|(modified, path)| (path, modified))
}

/// The end of a rollout that is read for whether its last turn still runs.
const TURN_TAIL: u64 = 256 * 1024;

/// Whether a rollout's last turn is still going (`task_started` without `task_complete`), from
/// its last records; None when they hold no turn. A record being written is left out.
pub fn codex_turn_open(path: &Path) -> Option<bool> {
    let mut file = fs::File::open(path).ok()?;
    let size = file.metadata().ok()?.len();
    let start = size.saturating_sub(TURN_TAIL);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    let mut reader = if start > 0 {
        crate::lines::LineReader::starting_mid_file()
    } else {
        crate::lines::LineReader::default()
    };
    let mut stats = crate::codex::CodexStats::default();
    reader.feed(&bytes, |line| stats.record(line));
    stats.turn_changed.map(|_| stats.turn_open)
}

/// The account's Codex usage limits from the newest rollouts written within the last days: the
/// last `token_count` record in the end of the newest one that has one, of the newest `files`.
/// Nothing else of the rollouts is read.
pub fn codex_last_limits(codex: &Path, now: i64, files: usize) -> Option<crate::CodexLimits> {
    let mut newest: Vec<_> = rollouts(codex)
        .into_iter()
        .filter(|(modified, _)| now - modified <= ENDED_MS)
        .collect();
    newest.sort_by_key(|(modified, _)| std::cmp::Reverse(*modified));
    newest.into_iter().take(files).find_map(|(_, path)| {
        let mut file = fs::File::open(path).ok()?;
        let size = file.metadata().ok()?.len();
        let start = size.saturating_sub(crate::usage::CODEX_TAIL);
        file.seek(SeekFrom::Start(start)).ok()?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).ok()?;
        crate::usage::codex_limits_in(&bytes, start > 0)
    })
}

/// This machine's running Codex sessions: those whose writer lock a process holds, and their
/// rollouts. A lock without a rollout is a session not yet asked anything, which has nothing to
/// show.
pub fn codex_sessions(codex: &Path) -> Vec<FoundCodex> {
    let Ok(locks) = fs::read_dir(codex.join("thread-writer-locks")) else {
        return Vec::new();
    };
    let held: Vec<String> = locks
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name();
            let id = crate::codex::lock_session(name.to_str()?)?.to_owned();
            writer_held(&entry.path()).then_some(id)
        })
        .collect();
    if held.is_empty() {
        return Vec::new();
    }
    let names = codex_names(codex);
    let files = rollouts(codex);
    held.into_iter()
        .filter_map(|id| {
            let (_, path) = files
                .iter()
                .find(|(_, p)| p.to_str().and_then(crate::codex::session_of) == Some(&id))?;
            Some(FoundCodex {
                rollout: stat(path)?,
                name: names.iter().find(|(n, _)| *n == id).map(|(_, v)| v.clone()),
                pid: None,
                id,
            })
        })
        .collect()
}

fn read_head(path: &str) -> Vec<u8> {
    let mut bytes = Vec::new();
    if let Ok(file) = fs::File::open(path) {
        let _ = file.take(HEAD_MAX).read_to_end(&mut bytes);
    }
    bytes
}

fn stat(path: &Path) -> Option<FileStat> {
    let meta = fs::metadata(path).ok().filter(|m| m.is_file())?;
    Some(FileStat {
        path: path.to_string_lossy().into_owned(),
        size: meta.len(),
    })
}

pub fn read(requests: &[ReadRequest]) -> Vec<Chunk> {
    requests
        .iter()
        .map(|request| {
            let mut chunk = Chunk {
                path: request.path.clone(),
                offset: request.offset,
                size: 0,
                bytes: Vec::new(),
            };
            let Ok(mut file) = fs::File::open(&request.path) else {
                return chunk;
            };
            chunk.size = file.metadata().map(|m| m.len()).unwrap_or(0);
            if chunk.size > request.offset && file.seek(SeekFrom::Start(request.offset)).is_ok() {
                let _ = file.take(request.max).read_to_end(&mut chunk.bytes);
            }
            chunk
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_live_sessions_and_reads_ranges() {
        let claude = std::env::temp_dir()
            .join(format!("am-fs-{}", std::process::id()))
            .join(".claude");
        let put = |rel: &str, text: &str| {
            let path = claude.join(rel);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        };
        put("sessions/10.json", r#"{"pid":10,"sessionId":"live-1"}"#);
        put("sessions/11.json", r#"{"pid":11,"sessionId":"dead-1"}"#);
        put("sessions/10.abc.key", "secret");
        put("projects/p/live-1.jsonl", "0123456789\n");
        put(
            "projects/p/live-1/subagents/agent-x1.meta.json",
            r#"{"agentType":"Explore"}"#,
        );
        put("projects/p/live-1/subagents/agent-x1.jsonl", "{}\n");
        put("agent-monitor/live-1.json", r#"{"session_id":"live-1"}"#);

        let files = session_files(&claude);
        assert_eq!(files.len(), 2);
        assert!(
            files
                .iter()
                .any(|f| f.pid == 11 && f.session_id == "dead-1")
        );

        let mut places = Places::default();
        let discovery = discover(&claude, |file| file.pid == 10, &mut places);
        assert_eq!(discovery.sessions.len(), 1);
        let session = &discovery.sessions[0];
        assert_eq!(session.transcript.as_ref().unwrap().size, 11);
        assert_eq!(session.subagents.len(), 1);
        assert!(session.subagents[0].meta.is_some() && session.subagents[0].transcript.is_some());
        assert!(session.statusline.is_some());
        assert_eq!(discovery.recent.len(), 1);
        assert_eq!(discovery.recent[0].session, "live-1");
        assert!(discovery.recent[0].modified > 0);

        let path = session.transcript.as_ref().unwrap().path.clone();
        let chunks = read(&[
            ReadRequest {
                path: path.clone(),
                offset: 3,
                max: 4,
            },
            ReadRequest {
                path,
                offset: 11,
                max: 4,
            },
        ]);
        assert_eq!(chunks[0].bytes, b"3456");
        assert_eq!(chunks[0].size, 11);
        assert!(chunks[1].bytes.is_empty());

        // The next poll knows the folder: it sees the file grow and a new subagent there, and
        // still finds a session that started meanwhile.
        put("projects/p/live-1.jsonl", "0123456789\n0123456789\n");
        put("projects/p/live-1/subagents/agent-x2.jsonl", "{}\n");
        put("sessions/12.json", r#"{"pid":12,"sessionId":"live-2"}"#);
        let alive = |file: &crate::SessionFile| file.pid != 11;
        let sizes = |discovery: &Discovery| {
            let mut found: Vec<_> = discovery
                .sessions
                .iter()
                .map(|s| {
                    let size = s.transcript.as_ref().map(|t| t.size);
                    (s.file.session_id.clone(), size, s.subagents.len())
                })
                .collect();
            found.sort();
            found
        };
        // Not asked anything yet, `live-2` has no files and is searched for again each time.
        assert_eq!(
            sizes(&discover(&claude, alive, &mut places)),
            [("live-1".into(), Some(22), 2), ("live-2".into(), None, 0)]
        );
        put("projects/q/live-2.jsonl", "{}\n");
        assert_eq!(
            sizes(&discover(&claude, alive, &mut places)),
            [
                ("live-1".into(), Some(22), 2),
                ("live-2".into(), Some(3), 0)
            ]
        );
        let _ = fs::remove_dir_all(claude.parent().unwrap());
    }
}

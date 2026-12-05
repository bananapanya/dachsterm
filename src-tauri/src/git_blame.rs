//! Line authors of the file a tab shows (GV.3): `git blame --porcelain`, read where the file is
//! (this PC, WSL or a server) through `git_run`, like every other Git query. The window parses the
//! output and follows edits itself, so typing never runs Git. A tab reads once when the view is
//! turned on and again after a save; a large file can take a while, so a read can be stopped.
use crate::ui_text::MessageKey as Msg;
#[cfg(test)]
mod tests;

use crate::{
    AppState, encoding,
    git_run::{GitHost, NO_GIT, args, git_run},
    git_status::first_line,
    remote_exec::{Failure, Limits, Output},
    source::Source,
    stops::{Stop, Stops},
    storage::Result,
};
use serde::Serialize;
use std::{path::Path, time::Duration};
use tauri::State;

/// Git walks the whole history of the file, which on a big repository takes long.
const TIMEOUT: Duration = Duration::from_secs(30);
/// About four times a 2MiB file: each line has its own header, and its text comes back too.
const MAX_OUTPUT: usize = 16 * 1024 * 1024;
const MAX_PATH: usize = 4096;
const MAX_ID: usize = 64;

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum BlameRead {
    /// `root` is the repository's top folder as Git spells it. `porcelain` is Git's output with
    /// each line's text decoded from the file's encoding and the rest as UTF-8.
    Blame {
        root: String,
        porcelain: String,
    },
    /// The file is not in a Git working tree.
    Outside,
    /// The file is in one, but Git does not track it.
    Untracked,
    /// Git's copy holds bytes no text has (NUL), so there are no lines to name authors for.
    Binary,
    TooLarge,
    TimedOut,
    /// `git_blame_cancel`, or the app quitting, stopped it.
    Stopped,
}

/// Reads in progress, so `git_blame_cancel` can reach one. Each read has its own ID.
#[derive(Default)]
pub struct Blames(Stops);

impl Blames {
    pub fn cancel_all(&self) {
        self.0.cancel_all();
    }
}

fn invalid_path() -> String {
    Msg::NATIVE_GIT_BLAME_THE_FILE_PATH_IS_INVALID.into()
}

/// The folder Git runs in and the name it is given there. Git runs in the file's own folder, so a
/// file in a nested repository or a linked worktree belongs to that one. `native` is this PC,
/// whose paths follow its own rules; elsewhere a path is POSIX.
pub(crate) fn split_path(path: &str, native: bool) -> Result<(String, String)> {
    if path.is_empty() || path.len() > MAX_PATH || path.contains('\0') {
        return Err(invalid_path());
    }
    let (folder, name) = if native {
        let whole = Path::new(path);
        let folder = whole.parent().and_then(Path::to_str);
        let name = whole.file_name().and_then(|name| name.to_str());
        match (whole.is_absolute(), folder, name) {
            (true, Some(folder), Some(name)) => (folder.to_string(), name.to_string()),
            _ => return Err(invalid_path()),
        }
    } else {
        match path.rsplit_once('/') {
            Some((folder, name)) if path.starts_with('/') => {
                let folder = if folder.is_empty() { "/" } else { folder };
                (folder.to_string(), name.to_string())
            }
            _ => return Err(invalid_path()),
        }
    };
    if matches!(name.as_str(), "" | "." | "..") {
        return Err(invalid_path());
    }
    Ok((folder, name))
}

/// The top folder, whether Git tracks the file, and its authors, stopping at the first that fails.
/// The name always comes after `--`, and pathspecs are literal (`git_run`). `--no-textconv` keeps
/// a repository's settings from starting a program; Korean file names stay unquoted.
pub(crate) fn commands(name: &str) -> [Vec<String>; 3] {
    let with_name = |mut command: Vec<String>| {
        command.push(name.to_string());
        command
    };
    [
        args(["rev-parse", "--show-toplevel"]),
        with_name(args(["ls-files", "--error-unmatch", "--"])),
        with_name(args([
            "-c",
            "core.quotePath=false",
            "blame",
            "--porcelain",
            "--no-textconv",
            "--",
        ])),
    ]
}

/// Each line's text is in the file's encoding; Git writes names and commit titles in UTF-8.
pub(crate) fn decode(porcelain: &[u8], label: &str) -> String {
    let text_encoding = match label {
        "utf-8" | "utf-8-bom" => encoding_rs::UTF_8,
        other => encoding::get(other).unwrap_or(encoding_rs::UTF_8),
    };
    let mut first = true;
    let lines = porcelain.split(|b| *b == b'\n').map(|line| match line {
        [b'\t', text @ ..] => {
            let (text, _) = text_encoding.decode_without_bom_handling(text);
            // The mark a UTF-8 BOM file starts with is not part of its first line.
            let text = if first {
                text.trim_start_matches('\u{feff}')
            } else {
                text.as_ref()
            };
            first = false;
            format!("\t{text}")
        }
        header => String::from_utf8_lossy(header).into_owned(),
    });
    lines.collect::<Vec<_>>().join("\n")
}

/// What the three commands' output says. A NUL ends each command that succeeded, so their count
/// tells which one failed.
pub(crate) fn reading(output: Output, label: &str, no_git: &str) -> Result<BlameRead> {
    let parts: Vec<&[u8]> = output.stdout.splitn(3, |b| *b == 0).collect();
    let detail = first_line(&output.stderr);
    match (output.exit, parts.as_slice()) {
        (Some(0), [root, _, blame]) => {
            if blame.contains(&0) {
                return Ok(BlameRead::Binary);
            }
            let root = String::from_utf8_lossy(root).trim_end().to_string();
            Ok(BlameRead::Blame {
                root,
                porcelain: decode(blame, label),
            })
        }
        (Some(NO_GIT), [_]) => Err(no_git.to_string()),
        (Some(2), [_]) => Err(Msg::NATIVE_GIT_DIFF_CANNOT_ACCESS_THE_REPOSITORY_FOLDER.into()),
        (_, [_]) if detail.contains("not a git repository") => Ok(BlameRead::Outside),
        (_, [_, _]) => Ok(BlameRead::Untracked),
        _ => {
            let what = Msg::NATIVE_GIT_BLAME_LINE_AUTHORS.text();
            Err(if detail.is_empty() {
                Msg::NATIVE_GIT_DIFF_CANNOT_BE_READ.format(&[("what", &what)])
            } else {
                Msg::NATIVE_GIT_DIFF_CANNOT_BE_READ2.format(&[("what", &what), ("detail", &detail)])
            })
        }
    }
}

pub async fn read(host: &GitHost, path: &str, label: &str, mut stop: Stop) -> Result<BlameRead> {
    let (folder, name) = split_path(path, matches!(host, GitHost::Native(_)))?;
    let limits = Limits {
        timeout: TIMEOUT,
        max_output: MAX_OUTPUT,
    };
    let commands = commands(&name);
    // Dropping the run ends Git on this PC and in WSL, and closes the channel to a server.
    let output = tokio::select! {
        biased;
        _ = stop.wait() => return Ok(BlameRead::Stopped),
        output = git_run(host, &folder, &commands, limits) => output,
    };
    match output {
        Ok(output) => reading(output, label, host.no_git_text()),
        Err(Failure::TimedOut) => Ok(BlameRead::TimedOut),
        Err(Failure::TooLarge) => Ok(BlameRead::TooLarge),
        Err(Failure::Other(message)) => Err(message),
    }
}

/// Reads the line authors of a file a tab shows. `id` names this read for `git_blame_cancel`, and
/// `encoding` is the one the tab read the file with.
#[tauri::command]
pub async fn git_blame(
    state: State<'_, AppState>,
    blames: State<'_, Blames>,
    id: String,
    source: Source,
    path: String,
    encoding: String,
) -> Result<BlameRead> {
    if id.is_empty() || id.len() > MAX_ID {
        return Err(invalid_path());
    }
    let host = GitHost::resolve(&state.connections, &state.locals, &source).await?;
    let (stop, _running) = blames.0.begin(id);
    read(&host, &path, &encoding, stop).await
}

/// Stops a read. One that has already ended is left alone.
#[tauri::command]
pub fn git_blame_cancel(blames: State<'_, Blames>, id: String) {
    blames.0.cancel(&id);
}

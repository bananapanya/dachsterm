//! Where a chat works (AC.13): the folder's Git branches and switching between them, the files a
//! message can name, and the picture of an attachment. Git runs where the agent does, through the
//! connection the chat reaches it by, or with this PC's own git.
use super::{Agent, tool_input::cut};
use crate::{
    AppState,
    git_apply::{self, FailReason, GitAction, GitApplyResult},
    git_diff::{self, GitRefs},
    git_run::{GitHost, args, git_read},
    remote_exec::{self, Failure, Limits, quote},
    storage::Result,
    ui_text::MessageKey as Msg,
};
use base64::Engine;
use serde::Serialize;
use std::{
    path::Path,
    time::{Duration, Instant},
};
use tauri::State;

/// The files a message can name at most. A folder with more is cut, and says so.
const MAX_FILES: usize = 20_000;
/// How deep a folder that is no repository is listed.
const MAX_DEPTH: usize = 6;
const LIST_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(15),
    max_output: 4 * 1024 * 1024,
};
/// Git's own list of a repository: about 300,000 names of ordinary length.
const GIT_LIMITS: Limits = Limits {
    timeout: Duration::from_secs(15),
    max_output: 16 * 1024 * 1024,
};
/// How long a folder that is no repository is read before its list is cut.
const WALK_TIME: Duration = Duration::from_secs(5);
/// A picture shown in the chat. The window draws it small; a larger one is only named.
const MAX_PICTURE: u64 = 12 * 1024 * 1024;

/// Git as the chat's agent sees the folder: on its server, or on this PC.
async fn host(state: &AppState, id: &str) -> Result<GitHost> {
    let chat = state.chats.get(id)?;
    match &chat.agent {
        Agent::Remote(remote) => {
            let connection = remote.connection.lock().unwrap().clone();
            GitHost::ssh(&state.connections, &connection)
        }
        Agent::Local(_) => {
            let program = tokio::task::spawn_blocking(crate::git_credential::git_program)
                .await
                .map_err(|e| e.to_string())?;
            Ok(GitHost::Native(program))
        }
    }
}

/// The repository `folder` is in: its root, branches and worktrees. An error when it is in none.
#[tauri::command]
pub async fn chat_git_refs(
    state: State<'_, AppState>,
    id: String,
    folder: String,
) -> Result<GitRefs> {
    let host = host(&state, &id).await?;
    git_diff::refs(&host, &folder).await
}

/// Switches the repository at `root` to `branch`, or makes it there when `create` is set. Git
/// refuses when uncommitted changes are in the way; nothing is stashed or thrown away for it.
#[tauri::command]
pub async fn chat_checkout(
    state: State<'_, AppState>,
    id: String,
    root: String,
    branch: String,
    create: bool,
) -> Result<()> {
    let host = host(&state, &id).await?;
    let action = match create {
        true => GitAction::BranchCreate { name: branch },
        false => GitAction::Checkout { branch },
    };
    match git_apply::apply(&host, &root, &action).await? {
        GitApplyResult::Done { .. } => Ok(()),
        GitApplyResult::Failed {
            reason: FailReason::Uncommitted,
            ..
        } => Err(Msg::NATIVE_WORKPLACE_UNCOMMITTED_CHANGES_ARE_IN_THE_WAY.into()),
        // Git's words for a switch that changed files block start with "error: Your local
        // changes…", which tells little here; the state of the folder is asked instead.
        GitApplyResult::Failed { .. } if !create && changed(&host, &root).await => {
            Err(Msg::NATIVE_WORKPLACE_UNCOMMITTED_CHANGES_ARE_IN_THE_WAY.into())
        }
        GitApplyResult::Failed { detail, .. } | GitApplyResult::Paused { detail, .. } => {
            Err(Msg::NATIVE_WORKPLACE_COULD_NOT_SWITCH_BRANCH
                .format(&[("detail", &cut(&detail, 300))]))
        }
    }
}

/// Whether the folder holds anything changed or untracked. One that cannot be asked counts as not.
async fn changed(host: &GitHost, root: &str) -> bool {
    let command = args(["status", "--porcelain", "-z"]);
    match git_read(host, root, &[command], LIST_LIMITS).await {
        Ok(output) => output.exit == Some(0) && !output.stdout.is_empty(),
        Err(_) => false,
    }
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileList {
    /// Paths under the folder, with `/` between their parts.
    pub files: Vec<String>,
    /// More files than a list holds were found.
    pub truncated: bool,
}

fn listed(mut files: Vec<String>) -> FileList {
    let truncated = files.len() > MAX_FILES;
    files.truncate(MAX_FILES);
    FileList { files, truncated }
}

/// What Git knows of the folder, tracked or not, without what it ignores. None outside a
/// repository or without git.
async fn git_files(host: &GitHost, folder: &str) -> Option<FileList> {
    let command = args(["ls-files", "-z", "-co", "--exclude-standard"]);
    let output = match git_read(host, folder, &[command], GIT_LIMITS).await {
        Ok(output) => output,
        // A repository with more names than are read. Listing the folder instead would name what
        // Git ignores, so the list stays empty and says that it is cut.
        Err(Failure::TooLarge) => {
            return Some(FileList {
                files: vec![],
                truncated: true,
            });
        }
        Err(_) => return None,
    };
    if output.exit != Some(0) {
        return None;
    }
    let files = String::from_utf8_lossy(&output.stdout)
        .split('\0')
        .filter(|path| !path.is_empty())
        .take(MAX_FILES + 1)
        .map(String::from)
        .collect();
    Some(listed(files))
}

/// Hidden names and the folders of installed or built things say nothing about the work.
fn skipped(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules" || name == "target"
}

/// Whether `folder` is the user's home folder itself.
fn is_home(folder: &Path) -> bool {
    let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    dirs::home_dir().is_some_and(|home| real(&home) == real(folder))
}

/// The files of a folder on this PC that is no repository, as far as `depth` and for no longer
/// than `time`.
fn walk(folder: &Path, depth: usize, time: Duration) -> FileList {
    let until = Instant::now() + time;
    let entries = ignore::WalkBuilder::new(folder)
        .max_depth(Some(depth))
        .filter_entry(|entry| entry.depth() == 0 || !skipped(&entry.file_name().to_string_lossy()))
        .build();
    let mut files = Vec::new();
    let mut cut = false;
    for entry in entries.filter_map(|entry| entry.ok()) {
        if files.len() > MAX_FILES || Instant::now() >= until {
            cut = true;
            break;
        }
        if !entry.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        if let Ok(relative) = entry.path().strip_prefix(folder) {
            let parts: Vec<_> = relative
                .components()
                .map(|part| part.as_os_str().to_string_lossy().into_owned())
                .collect();
            files.push(parts.join("/"));
        }
    }
    let list = listed(files);
    FileList {
        truncated: list.truncated || cut,
        ..list
    }
}

/// The same on a server, with `find`. One more line than a list holds tells that it was cut.
fn find_script(folder: &str) -> String {
    format!(
        "cd -- {} && find . -maxdepth {MAX_DEPTH} \\( -name '.?*' -o -name node_modules -o -name target \\) -prune -o -type f -print 2>/dev/null | head -n {}",
        quote(folder),
        MAX_FILES + 1
    )
}

fn found(stdout: &[u8]) -> FileList {
    let files = String::from_utf8_lossy(stdout)
        .lines()
        .filter_map(|line| line.strip_prefix("./"))
        .filter(|path| !path.is_empty())
        .map(String::from)
        .collect();
    listed(files)
}

/// The files under `folder` that a message can name with `@`.
#[tauri::command]
pub async fn chat_files(
    state: State<'_, AppState>,
    id: String,
    folder: String,
) -> Result<FileList> {
    let host = host(&state, &id).await?;
    host.check_folder(&folder)?;
    if let Some(list) = git_files(&host, &folder).await {
        return Ok(list);
    }
    match &host {
        GitHost::Remote(handle) => {
            let output = remote_exec::run(handle, &find_script(&folder), LIST_LIMITS).await?;
            Ok(found(&output.stdout))
        }
        _ => tokio::task::spawn_blocking(move || {
            let folder = Path::new(&folder);
            // The home folder holds documents, pictures and other apps' data, which macOS asks
            // about folder by folder: only what lies directly in it is listed.
            let depth = if is_home(folder) { 1 } else { MAX_DEPTH };
            walk(folder, depth, WALK_TIME)
        })
        .await
        .map_err(|e| e.to_string()),
    }
}

/// The kinds of picture a web view draws, by the file's ending.
fn picture_type(path: &Path) -> Option<&'static str> {
    let ending = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ending.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return None,
    })
}

fn data_url(kind: &str, bytes: &[u8]) -> String {
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:{kind};base64,{encoded}")
}

fn picture_of(path: &Path) -> Option<String> {
    let kind = picture_type(path)?;
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_PICTURE {
        return None;
    }
    Some(data_url(kind, &std::fs::read(path).ok()?))
}

/// An attachment as a picture to show beside the message: the file at `path` on this PC, or the
/// clipboard's image while it is still the one with `digest`. None for anything that is no
/// picture, is too large or is gone; the attachment is then shown by its name alone.
#[tauri::command]
pub async fn chat_attachment_picture(
    path: Option<String>,
    digest: Option<String>,
) -> Result<Option<String>> {
    tokio::task::spawn_blocking(move || match (path, digest) {
        (Some(path), _) => picture_of(Path::new(&path)),
        (None, Some(expected)) => {
            let png = crate::prompt_files::clipboard_png().ok().flatten()?;
            (crate::prompt_files::digest(&png) == expected).then(|| data_url("image/png", &png))
        }
        (None, None) => None,
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_that_is_no_repository_lists_its_files_without_hidden_and_built_ones() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        for (path, text) in [
            ("a.txt", "a"),
            ("src/b.rs", "b"),
            (".env", "secret"),
            (".git/config", "x"),
            ("node_modules/pkg/index.js", "x"),
            ("target/debug/app", "x"),
            ("deep/1/2/3/4/5/6/too-deep.txt", "x"),
        ] {
            let file = root.join(path);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, text).unwrap();
        }
        let mut list = walk(root, MAX_DEPTH, WALK_TIME);
        list.files.sort();
        assert_eq!(list.files, ["a.txt", "src/b.rs"]);
        assert!(!list.truncated);
        // Only what lies directly in the folder, as for the home folder.
        assert_eq!(walk(root, 1, WALK_TIME).files, ["a.txt"]);
        // Time that ran out cuts the list, and it says so.
        let late = walk(root, MAX_DEPTH, Duration::ZERO);
        assert!(late.truncated && late.files.len() < 2);
    }

    #[test]
    fn a_list_longer_than_it_holds_is_cut_and_says_so() {
        let many = (0..MAX_FILES + 1).map(|n| format!("f{n}")).collect();
        let list = listed(many);
        assert_eq!(list.files.len(), MAX_FILES);
        assert!(list.truncated);
        assert!(!listed(vec!["one".into()]).truncated);
    }

    #[test]
    fn the_server_listing_quotes_the_folder_and_reads_find_lines() {
        let script = find_script("/home/a b/it's");
        assert!(script.starts_with("cd -- '/home/a b/it'\\''s' && find . -maxdepth 6"));
        let list = found(b"./a.txt\n./src/b c.rs\n.\nnoise\n");
        assert_eq!(list.files, ["a.txt", "src/b c.rs"]);
    }

    #[test]
    fn only_pictures_small_enough_are_shown() {
        let folder = tempfile::tempdir().unwrap();
        let png = folder.path().join("shot.PNG");
        std::fs::write(&png, [1u8, 2, 3]).unwrap();
        assert_eq!(
            picture_of(&png).as_deref(),
            Some("data:image/png;base64,AQID")
        );
        let text = folder.path().join("notes.txt");
        std::fs::write(&text, "x").unwrap();
        assert_eq!(picture_of(&text), None);
        assert_eq!(picture_of(&folder.path().join("missing.png")), None);
        assert_eq!(picture_of(folder.path()), None);
    }
}

//! Where a chat works (AC.13): the folder's Git branches and switching between them, the files a
//! message can name, and the picture of an attachment. Git runs where the agent does, through the
//! connection the chat reaches it by, or with this PC's own git.
use super::{Agent, tool_input::cut};
use crate::{
    AppState,
    git_apply::{self, FailReason, GitAction, GitApplyResult},
    git_diff::{self, GitRefs},
    git_run::{GitHost, NO_GIT, args, git_read},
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

/// Switches the repository at `root` to `branch`, or makes it there when `create` is set. A branch
/// only a remote has is made from `from` (`origin/name`), which it then follows. Git refuses when
/// uncommitted changes are in the way; nothing is stashed or thrown away for it.
#[tauri::command]
pub async fn chat_checkout(
    state: State<'_, AppState>,
    id: String,
    root: String,
    branch: String,
    create: bool,
    from: Option<String>,
) -> Result<()> {
    let host = host(&state, &id).await?;
    switch(&host, &root, branch, create, from).await
}

async fn switch(
    host: &GitHost,
    root: &str,
    branch: String,
    create: bool,
    from: Option<String>,
) -> Result<()> {
    // What the files would become, for asking afterwards why they could not.
    let target = match &from {
        Some(remote) => format!("refs/remotes/{remote}"),
        None => branch.clone(),
    };
    let action = match (create, from) {
        (true, _) => GitAction::BranchCreate { name: branch },
        (false, Some(remote)) => GitAction::BranchTrack {
            name: branch,
            remote,
        },
        (false, None) => GitAction::Checkout { branch },
    };
    match git_apply::apply(host, root, &action).await? {
        GitApplyResult::Done { .. } => Ok(()),
        // Git's words for a switch that changed files block start with "error: Your local
        // changes…", which tells little here; the folder is asked instead.
        GitApplyResult::Failed {
            reason: FailReason::Git,
            ..
        } if !create && in_the_way(host, root, &target).await => {
            Err(Msg::NATIVE_WORKPLACE_UNCOMMITTED_CHANGES_ARE_IN_THE_WAY.into())
        }
        GitApplyResult::Failed {
            reason: FailReason::Timeout | FailReason::TooLarge,
            ..
        } => Err(Msg::NATIVE_WORKPLACE_SWITCHING_TOOK_TOO_LONG.into()),
        GitApplyResult::Failed { detail, .. } | GitApplyResult::Paused { detail, .. } => {
            Err(Msg::NATIVE_WORKPLACE_COULD_NOT_SWITCH_BRANCH
                .format(&[("detail", &cut(&detail, 300))]))
        }
    }
}

/// Whether a switch to `target` failed over the folder's own changes: something is changed or
/// untracked, and Git's trial of the switch, which writes nothing, stops over it. A target that
/// is gone, or a folder that cannot be asked, is another failure, told in Git's words.
async fn in_the_way(host: &GitHost, root: &str, target: &str) -> bool {
    let ran = |command: Vec<String>| async move {
        git_read(host, root, &[command], LIST_LIMITS).await.ok()
    };
    let known = args(["rev-list", "--no-walk", "--quiet", "HEAD", target, "--"]);
    if !ran(known).await.is_some_and(|out| out.exit == Some(0)) {
        return false;
    }
    let status = args(["status", "--porcelain", "-z"]);
    if !ran(status)
        .await
        .is_some_and(|out| out.exit == Some(0) && !out.stdout.is_empty())
    {
        return false;
    }
    let trial = args(["read-tree", "-n", "-m", "-u", "HEAD", target]);
    ran(trial)
        .await
        .is_some_and(|out| !matches!(out.exit, Some(0) | Some(NO_GIT)))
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

/// A list too long or too slow to read: nothing is named, and the list says that it is cut.
fn cut_short() -> FileList {
    FileList {
        files: vec![],
        truncated: true,
    }
}

/// A name that is not UTF-8 was read with a replacement sign in it, and names no file as written.
fn spelled(path: &str) -> bool {
    !path.is_empty() && !path.contains('\u{fffd}')
}

/// What Git knows of the folder, tracked or not, without what it ignores. None outside a
/// repository or without git.
async fn git_files(host: &GitHost, folder: &str) -> Option<FileList> {
    let command = args(["ls-files", "-z", "-co", "--exclude-standard"]);
    let output = match git_read(host, folder, &[command], GIT_LIMITS).await {
        Ok(output) => output,
        // A repository with more names than are read, or one too slow to list. Listing the folder
        // instead would name what Git ignores and take as long again, so the list stays empty and
        // says that it is cut.
        Err(Failure::TooLarge | Failure::TimedOut) => return Some(cut_short()),
        Err(_) => return None,
    };
    if output.exit != Some(0) {
        return None;
    }
    let mut files: Vec<String> = String::from_utf8_lossy(&output.stdout)
        .split('\0')
        .filter(|path| spelled(path))
        .take(MAX_FILES + 1)
        .map(String::from)
        .collect();
    // A file in conflict is listed once for each side of it.
    files.dedup();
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

/// The same on a server, with `find`. One more line than a list holds tells that it was cut. The
/// home folder, where a chat without a folder works, is listed only directly, as on this PC.
fn find_script(folder: &str) -> String {
    format!(
        "cd -- {} || exit 1; depth={MAX_DEPTH}; [ \"$(pwd -P)\" = \"$(cd && pwd -P)\" ] && depth=1; find . -maxdepth $depth \\( -name '.?*' -o -name node_modules -o -name target \\) -prune -o -type f -print 2>/dev/null | head -n {}",
        quote(folder),
        MAX_FILES + 1
    )
}

fn found(stdout: &[u8]) -> FileList {
    let files = String::from_utf8_lossy(stdout)
        .lines()
        .filter_map(|line| line.strip_prefix("./"))
        .filter(|path| spelled(path))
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
            match remote_exec::run(handle, &find_script(&folder), LIST_LIMITS).await {
                Ok(output) => Ok(found(&output.stdout)),
                // Asked again with every `@`, a folder too large to read would be read each time.
                Err(Failure::TimedOut | Failure::TooLarge) => Ok(cut_short()),
                Err(failure) => Err(failure.into()),
            }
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
    // An attachment is named by its whole path; anything else would be read from where the app
    // happens to run.
    if !path.is_absolute() {
        return None;
    }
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

    /// A repository of this PC's git with two remotes that both have branch `x`.
    fn repository() -> Option<(GitHost, tempfile::TempDir)> {
        let program = crate::git_credential::git_program()?;
        let folder = tempfile::tempdir().unwrap();
        let git = |at: &Path, args: &[&str]| {
            let done = std::process::Command::new(&program)
                .current_dir(at)
                .args([
                    "-c",
                    "user.name=probe",
                    "-c",
                    "user.email=probe@example.invalid",
                ])
                .args([
                    "-c",
                    "commit.gpgsign=false",
                    "-c",
                    "core.hooksPath=.git/hooks",
                ])
                .args(args)
                .output()
                .unwrap();
            assert!(done.status.success(), "{args:?}: {done:?}");
        };
        let work = folder.path().join("work");
        std::fs::create_dir_all(&work).unwrap();
        git(&work, &["init", "-q", "-b", "main"]);
        // Git for Windows turns line ends into CRLF on checkout by default; a file then written
        // here with LF would be a change of its own, whatever its words.
        git(&work, &["config", "core.autocrlf", "false"]);
        std::fs::write(work.join("f.txt"), "one\n").unwrap();
        git(&work, &["add", "."]);
        git(&work, &["commit", "-q", "-m", "one"]);
        git(&work, &["checkout", "-q", "-b", "other"]);
        std::fs::write(work.join("f.txt"), "two\n").unwrap();
        std::fs::write(work.join("new.txt"), "new\n").unwrap();
        git(&work, &["add", "."]);
        git(&work, &["commit", "-q", "-m", "two"]);
        git(&work, &["checkout", "-q", "main"]);
        for remote in ["origin", "upstream"] {
            let bare = folder.path().join(format!("{remote}.git"));
            git(
                folder.path(),
                &["init", "-q", "--bare", bare.to_str().unwrap()],
            );
            git(&work, &["remote", "add", remote, bare.to_str().unwrap()]);
            let from = if remote == "origin" { "main" } else { "other" };
            git(&work, &["push", "-q", remote, &format!("{from}:x")]);
            git(&work, &["fetch", "-q", remote]);
        }
        Some((GitHost::Native(Some(program)), folder))
    }

    #[tokio::test]
    async fn a_switch_says_why_it_failed_and_follows_the_remote_that_was_picked() {
        let Some((host, folder)) = repository() else {
            return;
        };
        let work = folder.path().join("work");
        let root = work.to_str().unwrap();
        let uncommitted: String = Msg::NATIVE_WORKPLACE_UNCOMMITTED_CHANGES_ARE_IN_THE_WAY.into();
        let to = |branch: &str, from: Option<&str>| {
            switch(&host, root, branch.into(), false, from.map(String::from))
        };

        // A change to a file the other branch also changed is in the way.
        std::fs::write(work.join("f.txt"), "mine\n").unwrap();
        assert_eq!(to("other", None).await, Err(uncommitted.clone()));
        std::fs::write(work.join("f.txt"), "one\n").unwrap();
        // So is a file not tracked here that the other branch has.
        std::fs::write(work.join("new.txt"), "mine\n").unwrap();
        assert_eq!(to("other", None).await, Err(uncommitted.clone()));
        // A branch that is gone fails in Git's words, whatever else lies in the folder.
        let gone = to("gone", None).await.unwrap_err();
        assert_ne!(gone, uncommitted);
        assert!(gone.contains("gone"), "{gone}");
        std::fs::remove_file(work.join("new.txt")).unwrap();

        // Two remotes have `x`: the one picked is followed, without Git guessing.
        std::fs::write(work.join("unrelated.txt"), "kept\n").unwrap();
        assert_eq!(to("x", Some("upstream/x")).await, Ok(()));
        let git = |args: &[&str]| args.iter().map(|a| a.to_string()).collect::<Vec<_>>();
        let asked = git(&["rev-parse", "--abbrev-ref", "HEAD", "@{upstream}"]);
        let output = git_read(&host, root, &[asked], LIST_LIMITS).await.unwrap();
        assert_eq!(
            String::from_utf8_lossy(&output.stdout)
                .lines()
                .collect::<Vec<_>>(),
            ["x", "upstream/x"]
        );
        assert_eq!(
            std::fs::read_to_string(work.join("f.txt")).unwrap(),
            "two\n"
        );
        // The branch is here now, so making it again from the other remote fails in Git's words.
        assert_eq!(to("main", None).await, Ok(()));
        let taken = to("x", Some("origin/x")).await.unwrap_err();
        assert_ne!(taken, uncommitted);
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
        assert!(script.starts_with("cd -- '/home/a b/it'\\''s' || exit 1; depth=6;"));
        assert!(script.contains("find . -maxdepth $depth "));
        // A name that is not UTF-8 cannot be written into a message as it is, so it is left out.
        let list = found(b"./a.txt\n./src/b c.rs\n.\nnoise\n./bad\xff.txt\n");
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
        assert_eq!(picture_of(Path::new("shot.PNG")), None);
    }
}

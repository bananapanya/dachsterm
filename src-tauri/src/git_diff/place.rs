//! Where a file a tab shows sits in its repository (GV.2): the top folder and the file's name from
//! there, which `git_file_diff` and `git_apply` take. Git works it out in the file's own folder
//! (`--show-prefix`), so a symbolic link or a Windows short name on the way to the file does not
//! hide it the way comparing the two paths as text would.
use crate::{
    AppState,
    git_blame::split_path,
    git_run::{GitHost, NO_GIT, args, git_run},
    git_status::local::root_as_shell_spells,
    remote_exec::{Failure, Limits, Output},
    source::Source,
    storage::Result,
    ui_text::MessageKey as Msg,
};
use serde::Serialize;
use std::time::Duration;

const LIMITS: Limits = Limits {
    timeout: Duration::from_secs(10),
    max_output: 64 * 1024,
};

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FilePlace {
    /// `root` is spelled as the file's folder is on this PC and as Git prints it elsewhere, like
    /// the Git view's. `path` is relative to it with `/` between folders.
    Repo {
        root: String,
        path: String,
    },
    /// Not in a working tree, or inside a `.git` folder.
    Outside,
    NoGit,
}

/// `rev-parse` prints the top folder, then the folder's path from there (empty at the top).
fn place(output: &Output, folder: &str, name: &str, native: bool) -> Result<FilePlace> {
    match output.exit {
        Some(0) => {}
        Some(NO_GIT) => return Ok(FilePlace::NoGit),
        Some(2) => return Err(Msg::NATIVE_GIT_DIFF_CANNOT_ACCESS_THE_REPOSITORY_FOLDER.into()),
        _ => return Ok(FilePlace::Outside),
    }
    let head = String::from_utf8_lossy(&output.stdout);
    let mut lines = head.lines().map(|line| line.trim_end_matches('\r'));
    let (Some(top), prefix) = (lines.next().filter(|top| !top.is_empty()), lines.next()) else {
        return Ok(FilePlace::Outside);
    };
    let root = if native {
        root_as_shell_spells(folder, &head)
    } else {
        top.to_string()
    };
    Ok(FilePlace::Repo {
        root,
        path: format!("{}{name}", prefix.unwrap_or_default()),
    })
}

pub async fn locate(host: &GitHost, path: &str) -> Result<FilePlace> {
    let native = host.spells_folder();
    let (folder, name) = split_path(path, native)?;
    let command = args(["rev-parse", "--show-toplevel", "--show-prefix"]);
    match git_run(host, &folder, &[command], LIMITS).await {
        Ok(output) => place(&output, &folder, &name, native),
        Err(Failure::TimedOut | Failure::TooLarge) => Ok(FilePlace::Outside),
        Err(Failure::Other(message)) => Err(message),
    }
}

/// The repository of a file a tab shows, by its full path.
#[tauri::command]
pub async fn git_file_place(
    state: tauri::State<'_, AppState>,
    source: Source,
    path: String,
) -> Result<FilePlace> {
    let host = GitHost::resolve(&state.connections, &state.locals, &source).await?;
    locate(&host, &path).await
}

#[cfg(test)]
mod tests {
    use super::super::tests::git;
    use super::*;

    fn output(stdout: &str, exit: u32) -> Output {
        Output {
            stdout: stdout.as_bytes().to_vec(),
            stderr: Vec::new(),
            exit: Some(exit),
        }
    }

    #[test]
    fn the_prefix_and_the_name_make_the_path_from_the_top() {
        let found = place(
            &output("/srv/app\nsub/dir/\n", 0),
            "/srv/app/sub/dir",
            "a b.txt",
            false,
        );
        assert_eq!(
            found.unwrap(),
            FilePlace::Repo {
                root: "/srv/app".into(),
                path: "sub/dir/a b.txt".into()
            }
        );
        let top = place(&output("/srv/app\n\n", 0), "/srv/app", "파일.txt", false);
        assert_eq!(
            top.unwrap(),
            FilePlace::Repo {
                root: "/srv/app".into(),
                path: "파일.txt".into()
            }
        );
    }

    #[test]
    fn outside_a_repository_or_without_git_there_is_no_place() {
        let outside = "fatal: not a git repository";
        let mut failed = output("", 128);
        failed.stderr = outside.as_bytes().to_vec();
        assert_eq!(
            place(&failed, "/x", "a", false).unwrap(),
            FilePlace::Outside
        );
        assert_eq!(
            place(&output("", NO_GIT), "/x", "a", false).unwrap(),
            FilePlace::NoGit
        );
        assert!(place(&output("", 2), "/x", "a", false).is_err());
        assert_eq!(
            place(&output("", 0), "/x", "a", false).unwrap(),
            FilePlace::Outside
        );
    }

    /// This PC's real git, in a folder below the top and in `.git`.
    #[tokio::test]
    async fn a_real_repository() {
        let Some(program) = crate::git_credential::git_program() else {
            return;
        };
        let repo =
            std::env::temp_dir().join(format!("dachsterm-place-{} 한글", std::process::id()));
        let sub = repo.join("하위 폴더");
        std::fs::create_dir_all(&sub).unwrap();
        git(&repo, &["init", "-q", "-b", "main"]);
        let host = GitHost::Native(Some(program));
        let file = sub.join("a.txt");
        let found = locate(&host, file.to_str().unwrap()).await.unwrap();
        let FilePlace::Repo { root, path } = found else {
            panic!("{found:?}");
        };
        assert_eq!(path, "하위 폴더/a.txt");
        let spelled = repo.to_str().unwrap().replace('\\', "/");
        assert!(
            root.eq_ignore_ascii_case(&spelled),
            "{root} is not {spelled}"
        );
        let inside = repo.join(".git").join("config");
        assert_eq!(
            locate(&host, inside.to_str().unwrap()).await.unwrap(),
            FilePlace::Outside
        );
        std::fs::remove_dir_all(&repo).unwrap();
    }
}

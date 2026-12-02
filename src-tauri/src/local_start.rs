//! Where a local tab's shell starts: the home folder, or a folder of the tab's file panel.
use crate::ui_text::MessageKey as Msg;
use crate::{local::Target, local_files, storage::Result};
use portable_pty::CommandBuilder;

fn is_network_path(path: &str) -> bool {
    path.starts_with(r"\\") || path.starts_with("//")
}

/// A start folder in the form the tab's shell reads: a Linux path for WSL, a native path for the
/// others. A folder that is not there fails here, before anything is started for the tab.
pub(crate) fn folder(target: &Target, value: &str) -> Result<String> {
    let location = local_files::locate(target, value)?;
    // cmd.exe refuses a network path as its folder and starts in the Windows folder instead.
    if target.id == "cmd" && is_network_path(&location.shown) {
        return Err(Msg::NATIVE_LOCAL_START_COMMAND_PROMPT_NETWORK_PATH.into());
    }
    if !location.native.is_dir() {
        return Err(Msg::NATIVE_LOCAL_START_FOLDER_NOT_FOUND.into());
    }
    Ok(location.shown)
}

/// `wsl.exe` takes the folder as the value of `--cd`, which a target sets to `~`.
fn wsl_args(args: &[String], folder: &str) -> Vec<String> {
    let mut args = args.to_vec();
    // The last one, since a distribution may be named like the option.
    match args.iter().rposition(|arg| arg == "--cd") {
        Some(at) if at + 1 < args.len() => args[at + 1] = folder.into(),
        _ => args.extend(["--cd".into(), folder.into()]),
    }
    args
}

/// The shell of a local tab. `folder` is one that `folder` above returned.
pub(crate) fn command(
    target: &Target,
    env: &[(String, String)],
    folder: Option<&str>,
) -> CommandBuilder {
    let mut command = CommandBuilder::new(&target.program);
    let wsl = target.kind == "wsl";
    match folder {
        Some(folder) if wsl => command.args(wsl_args(&target.args, folder)),
        _ => command.args(&target.args),
    }
    match folder {
        Some(folder) if !wsl => {
            command.cwd(folder);
            // The PTY only changes the working directory. A POSIX shell that is not also given
            // PWD shows a linked folder by its real path (`/tmp/x` as `/private/tmp/x`).
            if cfg!(unix) {
                command.env("PWD", folder);
            }
        }
        // `wsl.exe` itself stays in the home folder, like a tab without a folder.
        _ => {
            if let Some(home) = dirs::home_dir() {
                command.cwd(home);
            }
        }
    }
    command.env("TERM", "xterm-256color");
    let (key, value) = crate::terminal_start::COLORTERM;
    command.env(key, value);
    for (key, value) in env {
        command.env(key, value);
    }
    command
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wsl() -> Target {
        let mut target = Target::for_test("wsl:Ubuntu", "wsl");
        target.args = ["--distribution", "Ubuntu", "--cd", "~"]
            .map(String::from)
            .to_vec();
        target
    }

    #[test]
    fn wsl_takes_the_folder_as_its_cd_argument() {
        assert_eq!(
            wsl_args(&wsl().args, "/home/me/my dir"),
            ["--distribution", "Ubuntu", "--cd", "/home/me/my dir"]
        );
        let named_like_option = ["--distribution", "--cd", "--cd", "~"].map(String::from);
        assert_eq!(
            wsl_args(&named_like_option, "/srv"),
            ["--distribution", "--cd", "--cd", "/srv"]
        );
        assert_eq!(wsl_args(&[], "/srv"), ["--cd", "/srv"]);
        let command = command(&wsl(), &[], Some("/srv/app"));
        let argv: Vec<_> = command.get_argv().iter().skip(1).cloned().collect();
        assert_eq!(argv, ["--distribution", "Ubuntu", "--cd", "/srv/app"]);
    }

    #[test]
    fn a_missing_or_relative_folder_opens_no_tab() {
        let dir = tempfile::tempdir().unwrap();
        let shell = Target::for_test("default-shell", "shell");
        let there = dir.path().join("there");
        std::fs::create_dir(&there).unwrap();
        std::fs::write(dir.path().join("file"), "").unwrap();
        let text = |name: &str| dir.path().join(name).to_string_lossy().into_owned();
        assert_eq!(folder(&shell, &text("there")).unwrap(), text("there"));
        assert!(folder(&shell, &text("gone")).is_err());
        assert!(folder(&shell, &text("file")).is_err());
        assert!(folder(&shell, "relative").is_err());
    }

    #[test]
    fn the_command_prompt_refuses_a_network_folder() {
        let cmd = Target::for_test("cmd", "shell");
        assert!(is_network_path(r"\\server\share\dir"));
        assert!(!is_network_path(r"C:\Users\me"));
        // Refused by its form, before the share is looked up.
        if cfg!(windows) {
            let error = folder(&cmd, r"\\server\share\dir").unwrap_err();
            assert_eq!(
                error,
                Msg::NATIVE_LOCAL_START_COMMAND_PROMPT_NETWORK_PATH.text()
            );
        }
    }

    /// What a shell started through a real PTY reports as `$PWD` and as its physical folder.
    #[cfg(unix)]
    fn started_in(start: Option<&str>) -> (String, String) {
        use portable_pty::{PtySize, native_pty_system};
        use std::{io::Read, time::Duration};
        let mut target = Target::for_test("sh", "shell");
        target.program = "/bin/sh".into();
        target.args = ["-c", "printf '<%s|%s>' \"$PWD\" \"$(pwd -P)\"; sleep 5"]
            .map(String::from)
            .to_vec();
        let size = PtySize {
            cols: 200,
            rows: 24,
            pixel_width: 0,
            pixel_height: 0,
        };
        let pair = native_pty_system().openpty(size).unwrap();
        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut child = pair
            .slave
            .spawn_command(command(&target, &[], start))
            .unwrap();
        // macOS gives no end of file once the shell exits, so the reader stops at the reply.
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut output = String::new();
            let mut buf = [0; 1024];
            while let Ok(n @ 1..) = reader.read(&mut buf) {
                output.push_str(&String::from_utf8_lossy(&buf[..n]));
                if output.contains('>') {
                    break;
                }
            }
            let _ = tx.send(output);
        });
        let output = rx.recv_timeout(Duration::from_secs(10));
        child.kill().unwrap();
        let output = output.expect("the shell printed its folder");
        let (logical, physical) = output
            .trim_start_matches('<')
            .trim_end_matches('>')
            .split_once('|')
            .expect("two folders");
        (logical.to_owned(), physical.to_owned())
    }

    #[cfg(unix)]
    #[test]
    fn the_shell_starts_in_the_folder_through_a_real_pty() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().canonicalize().unwrap();
        let shell = Target::for_test("default-shell", "shell");
        for name in ["plain", "공백 있는 폴더", "it's"] {
            let path = real.join(name);
            std::fs::create_dir(&path).unwrap();
            let start = folder(&shell, &path.to_string_lossy()).unwrap();
            let (logical, physical) = started_in(Some(&start));
            assert_eq!(logical, start);
            assert_eq!(physical, start);
        }
    }

    /// portable-pty sets the working directory only, and the shell then names the link's target.
    #[cfg(unix)]
    #[test]
    fn a_linked_folder_keeps_its_own_path_in_pwd() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().canonicalize().unwrap();
        std::fs::create_dir(real.join("target")).unwrap();
        std::os::unix::fs::symlink(real.join("target"), real.join("link")).unwrap();
        let shell = Target::for_test("default-shell", "shell");
        let start = folder(&shell, &real.join("link").to_string_lossy()).unwrap();
        let (logical, physical) = started_in(Some(&start));
        assert_eq!(logical, real.join("link").to_string_lossy());
        assert_eq!(physical, real.join("target").to_string_lossy());
    }

    #[cfg(unix)]
    #[test]
    fn a_tab_without_a_folder_starts_at_home() {
        let home = dirs::home_dir().unwrap().canonicalize().unwrap();
        assert_eq!(started_in(None).1, home.to_string_lossy());
    }
}

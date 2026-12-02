//! Names under a server's folder, found by the server's own `find`, and the same in a WSL
//! distribution. Nothing is installed: GNU and BusyBox `find` both have the options used here. The
//! output streams back on one exec channel and the app ranks the names itself. The channel, the
//! quoting and the wrapper below also run the content search (`content_remote.rs`).
//!
//! `find` writes nothing while it walks a large tree with no match, and such a process outlived
//! its closed channel and even a dropped connection. stdin is therefore left open, and a reader of
//! it stops `find` when stdin ends, which it does when the channel or the connection closes.
use super::{
    Ending, Hit, Query, Report, SearchEvent, Stop,
    parse::{EXIT_NO_FIND, EXIT_NO_FOLDER, Names, Problems, decode, joined},
};
use crate::ui_text::MessageKey as Msg;
use crate::{local::Target, remote_exec::OpenChannel, ssh::Host, storage::Result};
use russh::{ChannelMsg, client};
use std::process::Stdio;
use tokio::io::AsyncReadExt;

const CHANNEL: Msg = Msg::NATIVE_REMOTE_EXEC_COULD_NOT_OPEN_REMOTE_COMMAND;
const NO_WSL: Msg = Msg::NATIVE_FILE_SEARCH_COULD_NOT_RUN_IN_WSL;
const LOST: Msg = Msg::NATIVE_FILE_SEARCH_CONNECTION_LOST;

/// What a name search looks for, and where.
pub struct Place<'a> {
    pub root: &'a str,
    pub query: &'a Query,
    pub include_ignored: bool,
}

/// POSIX single quoting, for the script `sh` reads.
pub(super) fn posix(text: &str) -> String {
    crate::remote_exec::quote(text)
}

/// Quoting that POSIX shells and fish read alike, for a login shell nobody knows. fish reads `\\`
/// and `\'` as escapes inside single quotes, so those two characters go outside the quotes, where
/// both families read `\\` and `\'` as the character itself.
pub fn portable_quote(text: &str) -> String {
    if text.is_empty() {
        return "''".into();
    }
    let mut quoted = String::with_capacity(text.len() + 2);
    let mut open = false;
    for character in text.chars() {
        if character == '\'' || character == '\\' {
            if open {
                quoted.push('\'');
                open = false;
            }
            quoted.push('\\');
        } else if !open {
            quoted.push('\'');
            open = true;
        }
        quoted.push(character);
    }
    if open {
        quoted.push('\'');
    }
    quoted
}

/// The exec request for a server: `sh` runs the script whatever the login shell is.
pub fn login_command(script: &str) -> String {
    format!("sh -c {}", portable_quote(script))
}

/// A `find -path` pattern that holds `word` anywhere, its own `*?[\` taken literally.
fn pattern(word: &str) -> String {
    let mut escaped = String::with_capacity(word.len() + 2);
    escaped.push('*');
    for character in word.chars() {
        if matches!(character, '*' | '?' | '[' | '\\') {
            escaped.push('\\');
        }
        escaped.push(character);
    }
    escaped.push('*');
    escaped
}

/// Runs `command` in the background until it ends or stdin does, whichever is first. `cat` reads
/// a copy of stdin on fd 3 because a background job's own stdin is `/dev/null`, and it writes
/// nowhere so that, left behind, it does not hold the output open. `command` may be a pipeline:
/// only its first command gets that `/dev/null`, the others read the pipe, and `$p` is its last.
pub(super) fn ended_by_stdin(command: &str) -> String {
    format!(
        "exec 3<&0; {command} 3<&- & p=$!; \
         {{ cat <&3 >/dev/null 2>&1; kill \"$p\" 2>/dev/null; }} >/dev/null 2>&1 & w=$!; \
         exec 3<&-; wait \"$p\"; s=$?; kill \"$w\" 2>/dev/null; exit \"$s\""
    )
}

/// The script a server and a WSL distribution run, on one line because a csh login shell refuses
/// a line break inside quotes. The marker goes to stdout and stderr first, so what the login
/// shell's own files print is told apart. `find` runs from inside the folder so that the words
/// are matched below it, not against the folder's own path.
pub fn script(marker: &str, place: &Place) -> String {
    let test = if place.query.case_sensitive() {
        "-path"
    } else {
        "-ipath"
    };
    let hidden = if place.include_ignored {
        ""
    } else {
        "-name '.*' ! -name . -prune -o "
    };
    let words: Vec<String> = place
        .query
        .words()
        .iter()
        .map(|word| format!("{test} {}", posix(&pattern(word))))
        .collect();
    let find = format!("find . {hidden}-type f {} -print0", words.join(" "));
    format!(
        "printf '%s\\n' {marker}; printf '%s\\n' {marker} >&2; \
         cd -- {root} || exit {EXIT_NO_FOLDER}; \
         find . -prune {test} x -print0 >/dev/null 2>&1 || exit {EXIT_NO_FIND}; {run}",
        root = posix(place.root),
        run = ended_by_stdin(&find),
    )
}

pub(super) fn marker() -> String {
    format!("DACHSTERM-{}", uuid::Uuid::new_v4().simple())
}

/// What reads a run's output as it comes: the name search's and the content search's.
pub trait Output {
    /// False once nothing more is wanted. The run then ends, and closing its channel ends the
    /// command on the server.
    fn stdout(&mut self, data: &[u8]) -> Result<bool>;
    fn stderr(&mut self, data: &[u8]);
    /// Lets what waited long enough go to the window.
    fn tick(&mut self);
    /// The output has ended, with the command's exit code when one came.
    fn finish(self, exit: Option<u32>) -> Result<Ending>;
}

/// The output of one name search, turned into hits as it comes.
struct Run<'a, F: FnMut(SearchEvent)> {
    place: &'a Place<'a>,
    encoding: &'a str,
    names: Names,
    problems: Problems,
    report: &'a mut Report<F>,
}

impl<'a, F: FnMut(SearchEvent)> Run<'a, F> {
    fn new(
        place: &'a Place<'a>,
        encoding: &'a str,
        marker: &str,
        report: &'a mut Report<F>,
    ) -> Self {
        Self {
            place,
            encoding,
            names: Names::new(marker),
            problems: Problems::new(marker),
            report,
        }
    }
}

impl<F: FnMut(SearchEvent)> Output for Run<'_, F> {
    fn stdout(&mut self, data: &[u8]) -> Result<bool> {
        for name in self.names.feed(data)? {
            let Some(relative) = decode(&name, self.encoding) else {
                self.report.skip(1);
                continue;
            };
            let Some(rank) = self.place.query.rank(&relative) else {
                continue;
            };
            let path = joined(self.place.root, &relative);
            if !self.report.add(Hit { path, rank }) {
                return Ok(false);
            }
        }
        Ok(true)
    }
    fn stderr(&mut self, data: &[u8]) {
        self.problems.feed(data);
    }
    fn tick(&mut self) {
        self.report.tick();
    }
    fn finish(self, exit: Option<u32>) -> Result<Ending> {
        self.names.finish(exit)?;
        self.report.skip(self.problems.count);
        Ok(Ending::Finished)
    }
}

/// The name search on a server, over a channel of its own. Closing that channel ends `find` there.
pub async fn ssh<F: FnMut(SearchEvent) + Send>(
    handle: &client::Handle<Host>,
    place: &Place<'_>,
    encoding: &str,
    stop: Stop,
    report: &mut Report<F>,
) -> Result<Ending> {
    let marker = marker();
    let run = Run::new(place, encoding, &marker, report);
    run_ssh(handle, &script(&marker, place), encoding, stop, run).await
}

/// The name search in a WSL distribution: the same script, run by the distribution's own `sh`.
/// Walking its files through `\\wsl.localhost` from Windows is slow.
pub async fn wsl<F: FnMut(SearchEvent) + Send>(
    target: &Target,
    place: &Place<'_>,
    stop: Stop,
    report: &mut Report<F>,
) -> Result<Ending> {
    let marker = marker();
    // WSL writes Linux names as UTF-8.
    let run = Run::new(place, "utf-8", &marker, report);
    run_wsl(target, script(&marker, place), stop, run).await
}

/// Runs `script` on a server over an exec channel of its own and hands its output to `output`.
/// `encoding` is the session's: the script's words reach the server in the bytes its names use.
pub async fn run_ssh<O: Output + Send>(
    handle: &client::Handle<Host>,
    script: &str,
    encoding: &str,
    mut stop: Stop,
    mut output: O,
) -> Result<Ending> {
    let command = login_command(script);
    let command = if encoding == "utf-8" {
        command.into_bytes()
    } else {
        crate::encoding::encode(&command, encoding)?
    };
    let work = async {
        let channel = handle.channel_open_session().await.map_err(|_| CHANNEL)?;
        let mut open = OpenChannel(Some(channel));
        let channel = open.0.as_mut().expect("just opened");
        channel.exec(true, command).await.map_err(|_| CHANNEL)?;
        let mut exit = None;
        loop {
            let message = tokio::time::timeout(super::BATCH_WAIT, channel.wait()).await;
            match message {
                Err(_) => output.tick(),
                Ok(None) => break,
                Ok(Some(ChannelMsg::Data { data })) => {
                    if !output.stdout(&data)? {
                        // Dropping the channel here closes it, which stops the command.
                        return Ok(Ending::Finished);
                    }
                    output.tick();
                }
                Ok(Some(ChannelMsg::ExtendedData { data, .. })) => output.stderr(&data),
                Ok(Some(ChannelMsg::ExitStatus { exit_status })) => exit = Some(exit_status),
                Ok(Some(ChannelMsg::Failure)) => return Err(CHANNEL.into()),
                Ok(Some(_)) => {}
            }
        }
        if exit.is_none() && handle.is_closed() {
            return Err(LOST.into());
        }
        output.finish(exit)
    };
    tokio::select! {
        ending = work => ending,
        () = stop.wait() => Ok(Ending::Stopped),
    }
}

/// Runs `script` with a WSL distribution's own `sh` and hands its output to `output`.
pub async fn run_wsl<O: Output + Send>(
    target: &Target,
    script: String,
    mut stop: Stop,
    mut output: O,
) -> Result<Ending> {
    let mut command = tokio::process::Command::new(&target.program);
    command
        .args(crate::git_run::wsl_args(target, script))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    let work = async {
        let mut child = command.spawn().map_err(|_| NO_WSL)?;
        // Held open until the run ends: its end is what stops the command.
        let _stdin = child.stdin.take();
        let (Some(mut stdout), Some(mut stderr)) = (child.stdout.take(), child.stderr.take())
        else {
            return Err(NO_WSL.into());
        };
        let (mut out, mut err) = (vec![0u8; 64 * 1024], vec![0u8; 8 * 1024]);
        let (mut out_open, mut err_open) = (true, true);
        while out_open || err_open {
            tokio::select! {
                read = stdout.read(&mut out), if out_open => match read {
                    Ok(0) | Err(_) => out_open = false,
                    Ok(n) => {
                        if !output.stdout(&out[..n])? {
                            return Ok(Ending::Finished);
                        }
                    }
                },
                read = stderr.read(&mut err), if err_open => match read {
                    Ok(0) | Err(_) => err_open = false,
                    Ok(n) => output.stderr(&err[..n]),
                },
                () = tokio::time::sleep(super::BATCH_WAIT) => {}
            }
            output.tick();
        }
        let status = child.wait().await.map_err(|_| NO_WSL)?;
        let exit = status.code().and_then(|code| u32::try_from(code).ok());
        output.finish(exit)
    };
    tokio::select! {
        ending = work => ending,
        () = stop.wait() => Ok(Ending::Stopped),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::super::{NAME_LIMIT, NO_FOLDER, parse::NO_FIND};
    use super::*;
    use std::{fs, path::Path, time::Duration};

    #[test]
    fn portable_quoting_keeps_backslashes_and_quotes_outside() {
        assert_eq!(portable_quote(""), "''");
        assert_eq!(portable_quote("a b"), "'a b'");
        assert_eq!(portable_quote("it's"), r"'it'\''s'");
        assert_eq!(portable_quote(r"a\\b"), r"'a'\\\\'b'");
        assert_eq!(portable_quote(r"end\"), r"'end'\\");
        assert_eq!(portable_quote(r"\'"), r"\\\'");
        assert_eq!(portable_quote("$(id) `id` 한글"), "'$(id) `id` 한글'");
    }

    #[test]
    fn glob_characters_in_a_word_are_taken_literally() {
        assert_eq!(pattern("a*b?c[d]e\\f"), r"*a\*b\?c\[d]e\\f*");
        assert_eq!(pattern("한글"), "*한글*");
    }

    #[test]
    fn the_script_quotes_the_folder_and_every_word() {
        let query = Query::new("it's 한*", false).unwrap();
        let place = Place {
            root: "/srv/my dir",
            query: &query,
            include_ignored: false,
        };
        let line = script("M", &place);
        assert!(
            !line.contains('\n'),
            "a csh login shell refuses line breaks"
        );
        assert!(line.contains("cd -- '/srv/my dir' || exit 96;"));
        assert!(line.contains(
            r"find . -name '.*' ! -name . -prune -o -type f -ipath '*it'\''s*' -ipath '*한\**' -print0"
        ));
        let sensitive = Query::new("A", true).unwrap();
        let all = Place {
            root: "/",
            query: &sensitive,
            include_ignored: true,
        };
        assert!(script("M", &all).contains("find . -type f -path '*A*' -print0"));
    }

    struct Tree(tempfile::TempDir);

    impl Tree {
        fn new(files: &[&str]) -> Self {
            let tree = Self(tempfile::tempdir().unwrap());
            for file in files {
                let path = tree.0.path().join(file);
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(path, b"x").unwrap();
            }
            tree
        }
        fn root(&self) -> String {
            self.0.path().to_str().unwrap().to_owned()
        }
    }

    /// A stand-in for `wsl.exe --distribution U --exec sh -c <script>` that runs the script with
    /// this computer's `sh` and `find` (BSD on macOS, GNU on Linux).
    fn fake_wsl(folder: &Path) -> Target {
        let program = folder.join("wsl.exe");
        fs::write(&program, "#!/bin/sh\nshift 3\nexec \"$@\"\n").unwrap();
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        let mut target = Target::for_test("wsl:U", "wsl");
        target.program = program;
        target
    }

    async fn wsl_search(root: &str, words: &str, include: bool) -> Result<(Vec<Hit>, SearchEvent)> {
        let tools = tempfile::tempdir().unwrap();
        let target = fake_wsl(tools.path());
        let query = Query::new(words, false).unwrap();
        let place = Place {
            root,
            query: &query,
            include_ignored: include,
        };
        let mut events = Vec::new();
        let mut report = Report::new(NAME_LIMIT, |event| events.push(event));
        let ending = wsl(&target, &place, Stop::never(), &mut report).await?;
        assert_eq!(ending, Ending::Finished);
        report.finish(false);
        let done = events.pop().unwrap();
        let mut hits: Vec<Hit> = events
            .into_iter()
            .flat_map(|event| match event {
                SearchEvent::Names { hits } => hits,
                other => panic!("unexpected {other:?}"),
            })
            .collect();
        hits.sort_by(|a, b| (a.rank, &a.path).cmp(&(b.rank, &b.path)));
        Ok((hits, done))
    }

    #[tokio::test]
    async fn this_computers_find_runs_the_script_as_a_server_would() {
        let tree = Tree::new(&[
            "src/terminal/launch.ts",
            "src/launch/index.ts",
            "src/.cache/launch.ts",
            "it's [a]*?\\b/launch.ts",
            "한글 폴더/보고서 launch.ts",
            "other.rs",
        ]);
        let root = format!("{}/", tree.root());
        let (hits, done) = wsl_search(&root, "LAUNCH ts", false).await.unwrap();
        let paths: Vec<(u8, &str)> = hits
            .iter()
            .map(|hit| (hit.rank, hit.path.strip_prefix(&root).unwrap()))
            .collect();
        assert_eq!(
            paths,
            [
                (0, "it's [a]*?\\b/launch.ts"),
                (0, "src/terminal/launch.ts"),
                (0, "한글 폴더/보고서 launch.ts"),
                (1, "src/launch/index.ts"),
            ]
        );
        assert!(matches!(
            done,
            SearchEvent::Done {
                count: 4,
                skipped: 0,
                ..
            }
        ));
        let (all, _) = wsl_search(&root, "launch", true).await.unwrap();
        assert!(
            all.iter()
                .any(|hit| hit.path.ends_with("src/.cache/launch.ts"))
        );
    }

    #[tokio::test]
    async fn a_word_with_glob_characters_matches_only_itself() {
        let tree = Tree::new(&[
            "a*b.txt", "axxb.txt", "q?.txt", "qq.txt", "[x].txt", "x.txt",
        ]);
        for (word, only) in [("a*b", "a*b.txt"), ("q?", "q?.txt"), ("[x]", "[x].txt")] {
            let (hits, _) = wsl_search(&tree.root(), word, false).await.unwrap();
            let names: Vec<&str> = hits
                .iter()
                .map(|hit| hit.path.rsplit('/').next().unwrap())
                .collect();
            assert_eq!(names, [only], "{word}");
        }
    }

    #[tokio::test]
    async fn a_missing_folder_is_reported() {
        let tree = Tree::new(&[]);
        let missing = format!("{}/none", tree.root());
        let failed = wsl_search(&missing, "a", false).await;
        assert_eq!(failed.err().as_deref(), Some(NO_FOLDER.text()));
    }

    /// Runs `command` with stdin open, as the channel keeps it, and returns stdout and the exit.
    fn run_open(program: &str, args: &[&str]) -> (Vec<u8>, Option<u32>) {
        let mut child = std::process::Command::new(program)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take();
        let output = child.wait_with_output().unwrap();
        drop(stdin);
        (output.stdout, output.status.code().map(|code| code as u32))
    }

    /// Runs the exec request as each login shell on this computer would: `<shell> -c <command>`.
    #[test]
    fn every_login_shell_hands_the_same_script_to_sh() {
        let tree = Tree::new(&["it's/a\\\\b/end\\ name.txt", "$HOME `id`/x.txt"]);
        let query = Query::new("NAME", false).unwrap();
        let place = Place {
            root: &tree.root(),
            query: &query,
            include_ignored: false,
        };
        let command = login_command(&script("M", &place));
        let shells = [
            "/bin/sh",
            "/bin/bash",
            "/bin/zsh",
            "/usr/bin/fish",
            "/opt/homebrew/bin/fish",
        ];
        let shells: Vec<&str> = shells
            .into_iter()
            .filter(|shell| Path::new(shell).exists())
            .collect();
        assert!(shells.len() >= 2);
        for shell in shells {
            let (stdout, exit) = run_open(shell, &["-c", &command]);
            let mut names = Names::new("M");
            let found = names.feed(&stdout).unwrap();
            assert_eq!(found, [&b"it's/a\\\\b/end\\ name.txt"[..]], "{shell}");
            assert!(names.finish(exit).is_ok(), "{shell}");
        }
    }

    #[tokio::test]
    async fn a_silent_command_ends_with_stdin_and_a_finished_one_ends_the_run() {
        // `sleep` stands in for a `find` that walks a large tree with no match.
        let mut child = tokio::process::Command::new("/bin/sh")
            .args(["-c", &ended_by_stdin("sleep 30")])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take();
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(child.try_wait().unwrap().is_none());
        drop(stdin);
        let ended = tokio::time::timeout(Duration::from_secs(5), child.wait()).await;
        assert!(ended.is_ok(), "the run outlived its closed stdin");
        // With stdin still open, the command ending is the end of the run, with its status.
        let started = std::time::Instant::now();
        let (_, exit) = run_open("/bin/sh", &["-c", &ended_by_stdin("sh -c 'exit 3'")]);
        assert_eq!(exit, Some(3));
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[tokio::test]
    async fn a_find_without_the_needed_options_is_named() {
        let tools = tempfile::tempdir().unwrap();
        // A `find` that knows no option, first on the PATH.
        let fake = tools.path().join("find");
        fs::write(
            &fake,
            "#!/bin/sh\necho \"find: unrecognized: $3\" >&2\nexit 1\n",
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&fake, fs::Permissions::from_mode(0o755)).unwrap();
        let tree = Tree::new(&["a.txt"]);
        let query = Query::new("a", false).unwrap();
        let place = Place {
            root: &tree.root(),
            query: &query,
            include_ignored: false,
        };
        let output = std::process::Command::new("/bin/sh")
            .args(["-c", &script("M", &place)])
            .env("PATH", format!("{}:/usr/bin:/bin", tools.path().display()))
            .stdin(Stdio::null())
            .output()
            .unwrap();
        let mut names = Names::new("M");
        names.feed(&output.stdout).unwrap();
        let exit = output.status.code().map(|code| code as u32);
        assert_eq!(names.finish(exit).err().as_deref(), Some(NO_FIND.text()));
    }
}

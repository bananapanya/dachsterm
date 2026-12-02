//! Finding text in a server's files, or a WSL distribution's, with what is there: `rg` when the
//! server has it, else GNU `grep -r`, else BusyBox's `find | xargs grep`. One script picks the tool
//! on the same channel, says which on a line of its own and runs it, so the app learns what the
//! results leave out. The channel, the wrapper that ends the command with stdin and the quoting
//! are the name search's (`remote.rs`).
use super::{
    Ending, LineMatch, SearchEvent, Stop,
    content::{ContentReport, Pattern, clip},
    parse::{
        EXIT_BAD_PATTERN, EXIT_NO_FOLDER, EXIT_NO_XARGS, Lines, Problems, Record, decode, joined,
    },
    remote::{Output, ended_by_stdin, marker, posix, run_ssh, run_wsl},
};
use crate::{local::Target, ssh::Host, storage::Result};
use russh::client;

/// Files one BusyBox `grep` reads. Stopping a search ends `xargs`, and a `grep` it started
/// finishes its files with nobody reading; fewer files bound that.
const XARGS_FILES: usize = 64;

/// What a content search looks for, and where.
pub struct Place<'a> {
    pub root: &'a str,
    pub pattern: &'a Pattern,
    pub include_ignored: bool,
}

/// The options `grep` and `rg` share: literal or extended regex, and case.
fn flags(place: &Place, regex_flag: &str) -> String {
    let mut flags = String::new();
    flags.push_str(if place.pattern.regex() {
        regex_flag
    } else {
        " -F"
    });
    if !place.pattern.case_sensitive() {
        flags.push_str(" -i");
    }
    flags
}

/// The script a server and a WSL distribution run, on one line as the name search's is. `rg` and
/// `grep` are first given the pattern on a line of their own, so that a pattern they refuse is
/// told apart from a file they could not read (both end with 2). The tool check looks at what
/// `grep -Z` writes, not only at its exit: BSD `grep` takes `-Z` for decompression and ends with 1
/// as GNU's does.
pub fn script(marker: &str, place: &Place) -> String {
    let pattern = posix(place.pattern.text());
    let rg_flags = flags(place, "");
    let grep_flags = flags(place, " -E");
    let checked = |tool: &str, flags: &str| {
        format!(
            "printf 'x\\n' | {tool}{flags} -e {pattern} >/dev/null 2>&1; \
             [ $? -ne 2 ] || exit {EXIT_BAD_PATTERN}"
        )
    };
    let all = place.include_ignored;
    let rg = format!(
        "rg -n --null --no-heading --color never --no-config --max-filesize 16M{rg_flags}{} \
         -e {pattern} -- .",
        if all { " --hidden --no-ignore" } else { "" },
    );
    // Without a folder, GNU `grep -r` searches the working folder and `--exclude-dir='.*'` does
    // not leave out `.` itself, as it would if given.
    let grep = format!(
        "grep -rnIZ{grep_flags}{} -e {pattern}",
        if all {
            ""
        } else {
            " --exclude-dir='.*' --exclude='.*'"
        },
    );
    let busybox = format!(
        "find .{} -type f -size -16384k -print0 | xargs -0 -n {XARGS_FILES} grep -nH{grep_flags} \
         -e {pattern} --",
        if all {
            ""
        } else {
            " -name '.*' ! -name . -prune -o"
        },
    );
    format!(
        "printf '%s\\n' {marker}; printf '%s\\n' {marker} >&2; \
         cd -- {root} || exit {EXIT_NO_FOLDER}; \
         if command -v rg >/dev/null 2>&1; then t=rg; \
         else case $(printf 'x\\n' | grep -Z -H -e x 2>/dev/null | tr '\\000' @) in \
         *@x) t=grep;; *) t=busybox;; esac; fi; \
         printf '%s\\n' \"$t\"; \
         case $t in \
         rg) {rg_check}; {rg_run};; \
         grep) {grep_check}; {grep_run};; \
         *) {{ find . -prune -print0 && printf '' | xargs -0 true; }} >/dev/null 2>&1 \
         || exit {EXIT_NO_XARGS}; {grep_check}; {busybox_run};; \
         esac",
        root = posix(place.root),
        rg_check = checked("rg --no-config", &rg_flags),
        rg_run = ended_by_stdin(&rg),
        grep_check = checked("grep", &grep_flags),
        grep_run = ended_by_stdin(&grep),
        busybox_run = ended_by_stdin(&busybox),
    )
}

/// The output of one content search, grouped by file as it comes. Each tool writes a file's lines
/// together, so a new name ends the file before it.
struct Run<'a, F: FnMut(SearchEvent)> {
    place: &'a Place<'a>,
    encoding: &'a str,
    lines: Lines,
    problems: Problems,
    report: &'a mut ContentReport<F>,
    /// The file whose lines are coming, by its name's bytes.
    current: Option<(Vec<u8>, Vec<LineMatch>)>,
    told: bool,
}

impl<'a, F: FnMut(SearchEvent)> Run<'a, F> {
    fn new(
        place: &'a Place<'a>,
        encoding: &'a str,
        marker: &str,
        report: &'a mut ContentReport<F>,
    ) -> Self {
        Self {
            place,
            encoding,
            lines: Lines::new(marker),
            problems: Problems::new(marker),
            report,
            current: None,
            told: false,
        }
    }
    /// Hands the file whose lines have all come to the report. False once a limit is reached.
    fn flush(&mut self) -> bool {
        let Some((name, lines)) = self.current.take() else {
            return true;
        };
        match decode(&name, self.encoding) {
            Some(relative) => self.report.add(joined(self.place.root, &relative), lines),
            // A name that is no text in the session's encoding cannot be opened by it.
            None => {
                self.report.skip(1);
                true
            }
        }
    }
    fn take(&mut self, record: Record) -> bool {
        if self
            .current
            .as_ref()
            .is_some_and(|(name, _)| *name != record.name)
            && !self.flush()
        {
            return false;
        }
        let (_, lines) = self
            .current
            .get_or_insert_with(|| (record.name, Vec::new()));
        lines.push(LineMatch {
            line: record.line,
            text: clip(&record.text),
        });
        // A file with more lines than the limit leaves room for ends the search now, not when
        // its last line has come.
        lines.len() <= self.report.room() || self.flush()
    }
}

impl<F: FnMut(SearchEvent)> Output for Run<'_, F> {
    fn stdout(&mut self, data: &[u8]) -> Result<bool> {
        let records = self.lines.feed(data)?;
        if !self.told
            && let Some(tool) = self.lines.tool()
        {
            self.told = true;
            self.report.tool(tool);
        }
        for record in records {
            if !self.take(record) {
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
    fn finish(mut self, exit: Option<u32>) -> Result<Ending> {
        self.lines.finish(exit)?;
        self.flush();
        self.report.skip(self.problems.count);
        Ok(Ending::Finished)
    }
}

/// The content search on a server, over a channel of its own. Closing it ends the search there.
pub async fn ssh<F: FnMut(SearchEvent) + Send>(
    handle: &client::Handle<Host>,
    place: &Place<'_>,
    encoding: &str,
    stop: Stop,
    report: &mut ContentReport<F>,
) -> Result<Ending> {
    let marker = marker();
    let run = Run::new(place, encoding, &marker, report);
    run_ssh(handle, &script(&marker, place), encoding, stop, run).await
}

/// The content search in a WSL distribution, by the distribution's own tools.
pub async fn wsl<F: FnMut(SearchEvent) + Send>(
    target: &Target,
    place: &Place<'_>,
    stop: Stop,
    report: &mut ContentReport<F>,
) -> Result<Ending> {
    let marker = marker();
    // WSL writes Linux names as UTF-8.
    let run = Run::new(place, "utf-8", &marker, report);
    run_wsl(target, script(&marker, place), stop, run).await
}

#[cfg(all(test, unix))]
mod tests {
    use super::super::{
        BAD_REGEX, LINE_LIMIT, NO_FOLDER, Options, Tool,
        parse::{Lines, NO_CONTENT_TOOLS},
        remote::login_command,
    };
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt, path::Path, process::Stdio, time::Duration};

    struct Tree(tempfile::TempDir);

    impl Tree {
        fn new(files: &[(&str, &[u8])]) -> Self {
            let tree = Self(tempfile::tempdir().unwrap());
            for (name, body) in files {
                let path = tree.0.path().join(name);
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(path, body).unwrap();
            }
            tree
        }
        fn root(&self) -> String {
            self.0.path().to_str().unwrap().to_owned()
        }
    }

    fn executable(path: &Path, body: &str) {
        fs::write(path, body).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    /// `rg` on this computer, when it is installed.
    fn rg_folder() -> Option<&'static str> {
        ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]
            .into_iter()
            .find(|folder| Path::new(folder).join("rg").exists())
    }

    /// A stand-in for `wsl.exe --distribution U --exec sh -c <script>` that runs the script with
    /// this computer's tools, finding them on `path` only.
    fn fake_wsl(folder: &Path, path: &str) -> Target {
        let program = folder.join("wsl.exe");
        executable(
            &program,
            &format!("#!/bin/sh\nshift 3\nPATH='{path}'\nexport PATH\nexec \"$@\"\n"),
        );
        let mut target = Target::for_test("wsl:U", "wsl");
        target.program = program;
        target
    }

    fn options(regex: bool, case_sensitive: bool, include_ignored: bool) -> Options {
        Options {
            case_sensitive,
            include_ignored,
            regex,
        }
    }

    type Found = Vec<(String, Vec<(u64, String)>)>;

    /// What a search through the fake distribution found, relative to `root` and sorted, the tool
    /// it said it used and its summary.
    async fn search(
        path: &str,
        root: &str,
        text: &str,
        options: Options,
    ) -> Result<(Found, Option<Tool>, SearchEvent)> {
        let tools = tempfile::tempdir().unwrap();
        let target = fake_wsl(tools.path(), path);
        let pattern = Pattern::new(text, options)?;
        let place = Place {
            root,
            pattern: &pattern,
            include_ignored: options.include_ignored,
        };
        let mut events = Vec::new();
        let mut report = ContentReport::new(|event| events.push(event));
        let ending = wsl(&target, &place, Stop::never(), &mut report).await?;
        assert_eq!(ending, Ending::Finished);
        let tool = report.used();
        report.finish(false);
        let done = events.pop().unwrap();
        let prefix = format!("{}/", root.trim_end_matches('/'));
        let mut found: Found = events
            .into_iter()
            .flat_map(|event| match event {
                SearchEvent::Matches { files } => files,
                SearchEvent::Tool { .. } => Vec::new(),
                other => panic!("unexpected {other:?}"),
            })
            .map(|file| {
                let path = file.path.strip_prefix(&prefix).unwrap().to_owned();
                let lines = file.lines.into_iter().map(|l| (l.line, l.text)).collect();
                (path, lines)
            })
            .collect();
        found.sort();
        Ok((found, tool, done))
    }

    fn one(path: &str, lines: &[(u64, &str)]) -> (String, Vec<(u64, String)>) {
        let lines = lines.iter().map(|(n, t)| (*n, t.to_string())).collect();
        (path.to_string(), lines)
    }

    fn sample() -> Tree {
        let mut binary = b"needle\0".to_vec();
        binary.extend(b"binary\n");
        let tree = Tree::new(&[
            ("src/a.rs", b"let x = a.b(1);\r\nNEEDLE 42\n"),
            ("src/b.txt", b"needle it's a\\b -dash\n"),
            ("it's dir/c.txt", "한글 needle\n".as_bytes()),
            (".hidden/d.txt", b"needle\n"),
            ("src/.env", b"needle\n"),
            ("target/e.txt", b"needle\n"),
            ("blob.bin", &binary),
        ]);
        fs::create_dir(tree.0.path().join(".git")).unwrap();
        fs::write(tree.0.path().join(".gitignore"), "target/\n").unwrap();
        tree
    }

    #[test]
    fn the_script_quotes_the_text_and_is_one_line() {
        let pattern = Pattern::new(r"it's a\b -x", options(false, false, false)).unwrap();
        let place = Place {
            root: "/srv/my dir",
            pattern: &pattern,
            include_ignored: false,
        };
        let line = script("M", &place);
        assert!(
            !line.contains('\n'),
            "a csh login shell refuses line breaks"
        );
        assert!(line.contains("cd -- '/srv/my dir' || exit 96;"));
        assert!(line.contains(r"rg -n --null --no-heading --color never --no-config --max-filesize 16M -F -i -e 'it'\''s a\b -x' -- ."));
        assert!(
            line.contains(
                r"grep -rnIZ -F -i --exclude-dir='.*' --exclude='.*' -e 'it'\''s a\b -x'"
            )
        );
        assert!(line.contains(
            r"find . -name '.*' ! -name . -prune -o -type f -size -16384k -print0 | xargs -0 -n 64 grep -nH -F -i -e 'it'\''s a\b -x' --"
        ));
        let regex = Pattern::new("a+", options(true, true, true)).unwrap();
        let all = Place {
            root: "/",
            pattern: &regex,
            include_ignored: true,
        };
        let line = script("M", &all);
        assert!(line.contains("--max-filesize 16M --hidden --no-ignore -e 'a+' -- ."));
        assert!(line.contains("grep -rnIZ -E -e 'a+'"));
        assert!(line.contains("find . -type f -size -16384k"));
    }

    #[tokio::test]
    async fn rg_finds_text_as_written_and_by_regex() {
        let Some(rg) = rg_folder() else {
            eprintln!("rg is not installed; its search is checked on a server");
            return;
        };
        let path = format!("{rg}:/usr/bin:/bin");
        let tree = sample();
        let root = tree.root();
        let (found, tool, _) = search(&path, &root, "needle", options(false, false, false))
            .await
            .unwrap();
        assert_eq!(tool, Some(Tool::Rg));
        // Hidden files, `.gitignore` and the binary file are left out.
        assert_eq!(
            found,
            [
                one("it's dir/c.txt", &[(1, "한글 needle")]),
                one("src/a.rs", &[(2, "NEEDLE 42")]),
                one("src/b.txt", &[(1, r"needle it's a\b -dash")]),
            ]
        );
        let (all, _, _) = search(&path, &root, "needle", options(false, true, true))
            .await
            .unwrap();
        let paths: Vec<&str> = all.iter().map(|(path, _)| path.as_str()).collect();
        assert_eq!(
            paths,
            [
                ".hidden/d.txt",
                "it's dir/c.txt",
                "src/.env",
                "src/b.txt",
                "target/e.txt"
            ]
        );
        // A quote, a backslash and a leading dash reach `rg` as typed.
        for text in [r"it's a\b", "-dash", "a.b(1)"] {
            let (found, _, _) = search(&path, &root, text, options(false, true, false))
                .await
                .unwrap();
            assert_eq!(found.len(), 1, "{text}");
        }
        let (regex, _, _) = search(&path, &root, r"NEEDLE \d+", options(true, true, false))
            .await
            .unwrap();
        assert_eq!(regex, [one("src/a.rs", &[(2, "NEEDLE 42")])]);
        let broken = search(&path, &root, "a(", options(true, false, false)).await;
        assert_eq!(broken.err().as_deref(), Some(BAD_REGEX.text()));
    }

    /// Without `rg`, macOS has BSD `grep`, whose `-Z` decompresses: the script must take the
    /// BusyBox way, which BSD `find`, `xargs` and `grep` also follow. Linux has GNU `grep`.
    #[tokio::test]
    async fn without_rg_grep_finds_the_same_lines() {
        let tree = sample();
        let root = tree.root();
        let path = "/usr/bin:/bin";
        let (found, tool, _) = search(path, &root, "needle", options(false, false, false))
            .await
            .unwrap();
        let expected = if cfg!(target_os = "macos") {
            Tool::Busybox
        } else {
            Tool::Grep
        };
        assert_eq!(tool, Some(expected));
        // Hidden files only are left out: no `.gitignore`, and the binary file is not a line.
        assert_eq!(
            found,
            [
                one("it's dir/c.txt", &[(1, "한글 needle")]),
                one("src/a.rs", &[(2, "NEEDLE 42")]),
                one("src/b.txt", &[(1, r"needle it's a\b -dash")]),
                one("target/e.txt", &[(1, "needle")]),
            ]
        );
        for text in [r"it's a\b", "-dash", "a.b(1)"] {
            let (found, _, _) = search(path, &root, text, options(false, true, false))
                .await
                .unwrap();
            assert_eq!(found.len(), 1, "{text}");
        }
        let (regex, _, _) = search(path, &root, "NEEDLE [0-9]+", options(true, true, false))
            .await
            .unwrap();
        assert_eq!(regex, [one("src/a.rs", &[(2, "NEEDLE 42")])]);
        let broken = search(path, &root, "a(", options(true, false, false)).await;
        assert_eq!(broken.err().as_deref(), Some(BAD_REGEX.text()));
        let missing = format!("{root}/none");
        let failed = search(path, &missing, "a", options(false, false, false)).await;
        assert_eq!(failed.err().as_deref(), Some(NO_FOLDER.text()));
    }

    #[tokio::test]
    async fn the_line_limit_ends_the_run() {
        let lines = "needle\n".repeat(LINE_LIMIT + 100);
        let tree = Tree::new(&[("a.txt", lines.as_bytes()), ("b.txt", lines.as_bytes())]);
        let path = rg_folder().map_or("/usr/bin:/bin".to_string(), |rg| {
            format!("{rg}:/usr/bin:/bin")
        });
        let (found, _, done) = search(&path, &tree.root(), "needle", options(false, false, false))
            .await
            .unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].1.len(), LINE_LIMIT);
        assert!(matches!(
            done,
            SearchEvent::Done {
                count: 1,
                lines: LINE_LIMIT,
                limited: true,
                ..
            }
        ));
    }

    #[tokio::test]
    async fn a_server_without_find_print0_or_xargs_0_is_named() {
        let tools = tempfile::tempdir().unwrap();
        // A `grep` that is neither GNU nor able to write NUL, and an `xargs` without `-0`.
        executable(&tools.path().join("xargs"), "#!/bin/sh\nexit 1\n");
        let path = format!("{}:/usr/bin:/bin", tools.path().display());
        let tree = Tree::new(&[("a.txt", b"a\n")]);
        let failed = search(&path, &tree.root(), "a", options(false, false, false)).await;
        if cfg!(target_os = "macos") {
            assert_eq!(failed.err().as_deref(), Some(NO_CONTENT_TOOLS.text()));
        }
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
    /// Regex text is full of backslashes, which fish reads differently inside quotes.
    #[test]
    fn every_login_shell_hands_the_same_text_to_the_tool() {
        let tree = Tree::new(&[
            ("a.txt", br"path C:\new\\tab 'q' $HOME `id`".as_slice()),
            ("b.txt", b"other\n"),
        ]);
        let pattern =
            Pattern::new(r"C:\\new\\\\tab 'q' \$HOME", options(true, true, false)).unwrap();
        let place = Place {
            root: &tree.root(),
            pattern: &pattern,
            include_ignored: false,
        };
        let command = login_command(&script("M", &place));
        let shells = [
            "/bin/sh",
            "/bin/bash",
            "/bin/zsh",
            "/usr/bin/fish",
            "/opt/homebrew/bin/fish",
            "/usr/local/bin/fish",
        ];
        let shells: Vec<&str> = shells
            .into_iter()
            .filter(|shell| Path::new(shell).exists())
            .collect();
        assert!(shells.len() >= 2);
        for shell in shells {
            let (stdout, exit) = run_open(shell, &["-c", &command]);
            let mut lines = Lines::new("M");
            let found = lines.feed(&stdout).unwrap();
            assert_eq!(found.len(), 1, "{shell}");
            assert_eq!(found[0].name, b"a.txt", "{shell}");
            assert!(lines.finish(exit).is_ok(), "{shell}");
        }
    }

    #[tokio::test]
    async fn a_stopped_search_ends_a_silent_tool() {
        let tools = tempfile::tempdir().unwrap();
        let pid_file = tools.path().join("pid");
        // An `rg` that accepts the pattern and then walks for a long time writing nothing.
        executable(
            &tools.path().join("rg"),
            &format!(
                "#!/bin/sh\ncase \"$*\" in *--null*) echo $$ > '{}'; exec sleep 30;; esac\nexit 1\n",
                pid_file.display()
            ),
        );
        let path = format!("{}:/usr/bin:/bin", tools.path().display());
        let target = fake_wsl(tools.path(), &path);
        let tree = Tree::new(&[("a.txt", b"a\n")]);
        let root = tree.root();
        let pattern = Pattern::new("zzqx", Options::default()).unwrap();
        let place = Place {
            root: &root,
            pattern: &pattern,
            include_ignored: false,
        };
        let (signal, stop) = Stop::signal();
        let mut report = ContentReport::new(|_| {});
        let stopping = async {
            for _ in 0..100 {
                if pid_file.exists() {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    signal.send_replace(true);
                    return;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            panic!("the tool never started");
        };
        let (ending, ()) = tokio::join!(wsl(&target, &place, stop, &mut report), stopping);
        assert_eq!(ending.unwrap(), Ending::Stopped);
        let pid = fs::read_to_string(&pid_file).unwrap();
        let alive = || {
            std::process::Command::new("kill")
                .args(["-0", pid.trim()])
                .stderr(Stdio::null())
                .status()
                .unwrap()
                .success()
        };
        for _ in 0..50 {
            if !alive() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("the silent tool outlived its stopped search");
    }
}

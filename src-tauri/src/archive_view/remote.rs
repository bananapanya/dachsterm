//! Archives on a server, looked into by the server's own Python (`archive_helper.py`). The archive
//! stays there: only its list, or one entry's bytes, comes back.
use super::{
    Collector, DAMAGED, DENIED, ENCRYPTED, ENTRY_LIMIT, EXPORT_LIMIT, EntryKind, Listing, MISSING,
    NO_PATH, NO_PYTHON, NOT_A_FILE, STOPPED, Stop, UNSUPPORTED_METHOD, base_name, local::Export,
};
use crate::ui_text::MessageKey as Msg;
use crate::{
    file_read::{self, FileRead, ReadOptions},
    remote_exec::OpenChannel,
    ssh::Host,
    storage::Result,
};
use russh::client;
use serde::{Deserialize, Serialize};
use std::{
    io,
    path::Path,
    pin::Pin,
    task::{Context, Poll},
};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader, ReadBuf};

pub(crate) const HELPER: &str = include_str!("../archive_helper.py");
/// Reads the helper from stdin, so the command line holds no quote or backslash for a login shell
/// to read its own way, and stdin stays open: the helper ends when the channel closes.
pub(crate) const BOOT: &str = "import sys;exec(sys.stdin.buffer.read(int(sys.argv[1])))";
/// What a login shell's own files may print before the helper's first line.
const NOISE_LIMIT: u64 = 64 * 1024;
/// One line of the helper: 500 rows at most, each name written as ASCII escapes.
const LINE_LIMIT: u64 = 32 * 1024 * 1024;
const CHANNEL: Msg = Msg::NATIVE_REMOTE_EXEC_COULD_NOT_OPEN_REMOTE_COMMAND;

/// Why the helper refused. It sends a word, and the words to show are the app's.
#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Reason {
    Encrypted,
    Missing,
    NotFile,
    NoPath,
    Denied,
    Method,
    #[serde(other)]
    Damaged,
}

impl Reason {
    fn message(self) -> Msg {
        match self {
            Reason::Encrypted => ENCRYPTED,
            Reason::Missing => MISSING,
            Reason::NotFile => NOT_A_FILE,
            Reason::NoPath => NO_PATH,
            Reason::Denied => DENIED,
            Reason::Method => UNSUPPORTED_METHOD,
            Reason::Damaged => DAMAGED,
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Line {
    Entries {
        entries: Vec<(String, EntryKind, u64, Option<i64>)>,
    },
    Done {
        truncated: bool,
        local_times: bool,
    },
    /// The entry's bytes follow this line.
    Entry {
        size: u64,
        modified: Option<i64>,
    },
    Failed {
        error: Reason,
    },
}

#[derive(Serialize)]
struct Request<'a> {
    operation: &'a str,
    path: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    entry: Option<&'a str>,
    /// Entries for a list, bytes for a read.
    limit: u64,
}

fn marker() -> String {
    format!("DACHSTERM-{}", uuid::Uuid::new_v4().simple())
}

/// What goes to the helper's stdin: the helper itself, then the request on one line.
fn input(request: &Request<'_>) -> Vec<u8> {
    let mut input = HELPER.as_bytes().to_vec();
    // Only strings and numbers, which always serialize.
    serde_json::to_writer(&mut input, request).expect("request serializes");
    input.push(b'\n');
    input
}

async fn start(
    handle: &client::Handle<Host>,
    request: &Request<'_>,
    marker: &str,
) -> Result<OpenChannel> {
    let channel = handle.channel_open_session().await.map_err(|_| CHANNEL)?;
    let open = OpenChannel(Some(channel));
    let channel = open.0.as_ref().expect("just opened");
    let command = format!("python3 -c '{BOOT}' {} {marker}", HELPER.len());
    channel.exec(true, command).await.map_err(|_| CHANNEL)?;
    channel
        .data(&input(request)[..])
        .await
        .map_err(|_| CHANNEL)?;
    Ok(open)
}

/// The next line without its line break, or `None` at the end.
async fn line(reader: &mut (impl AsyncBufRead + Unpin), limit: u64) -> Result<Option<Vec<u8>>> {
    let mut line = Vec::new();
    let read = reader
        .take(limit)
        .read_until(b'\n', &mut line)
        .await
        .map_err(|_| DAMAGED)?;
    if read == 0 {
        return Ok(None);
    }
    if line.pop() != Some(b'\n') {
        // Cut off by the limit, or the output ended in the middle of a line.
        return Err(DAMAGED.into());
    }
    if line.last() == Some(&b'\r') {
        line.pop();
    }
    Ok(Some(line))
}

/// Skips what came before the helper's own first line. No such line means no helper ran, and the
/// usual reason is a server without `python3`.
async fn after_marker(reader: &mut (impl AsyncBufRead + Unpin), marker: &str) -> Result<()> {
    let mut noise = 0;
    while noise <= NOISE_LIMIT {
        match line(reader, NOISE_LIMIT).await {
            Ok(Some(found)) if found == marker.as_bytes() => return Ok(()),
            Ok(Some(found)) => noise += found.len() as u64 + 1,
            Ok(None) | Err(_) => break,
        }
    }
    Err(NO_PYTHON.into())
}

async fn next(reader: &mut (impl AsyncBufRead + Unpin)) -> Result<Line> {
    let line = line(reader, LINE_LIMIT).await?.ok_or(DAMAGED)?;
    match serde_json::from_slice(&line).map_err(|_| DAMAGED)? {
        Line::Failed { error } => Err(error.message().into()),
        other => Ok(other),
    }
}

async fn listing(
    reader: &mut (impl AsyncBufRead + Unpin),
    marker: &str,
    mut progress: impl FnMut(u32),
) -> Result<Listing> {
    after_marker(reader, marker).await?;
    let mut list = Collector::new(ENTRY_LIMIT, false);
    loop {
        match next(reader).await? {
            Line::Entries { entries } => {
                for (name, kind, size, modified) in entries {
                    list.add(super::Entry {
                        name,
                        kind,
                        size,
                        modified,
                    });
                }
                progress(list.listing.entries.len() as u32);
            }
            Line::Done {
                truncated,
                local_times,
            } => {
                list.listing.truncated |= truncated;
                list.listing.local_times = local_times;
                return Ok(list.listing);
            }
            Line::Entry { .. } | Line::Failed { .. } => return Err(DAMAGED.into()),
        }
    }
}

/// The entry's declared size and time. Its bytes are what `reader` gives next.
async fn entry_head(
    reader: &mut (impl AsyncBufRead + Unpin),
    marker: &str,
) -> Result<(u64, Option<i64>)> {
    after_marker(reader, marker).await?;
    match next(reader).await? {
        Line::Entry { size, modified } => Ok((size, modified)),
        _ => Err(DAMAGED.into()),
    }
}

/// Counts what was read. Once an entry's bytes have begun the helper cannot say that they ended
/// early, as when a ZIP entry fails its checksum; a count short of the size says it.
struct Counted<R> {
    inner: R,
    count: u64,
}

impl<R: AsyncRead + Unpin> AsyncRead for Counted<R> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let before = buffer.filled().len();
        let result = Pin::new(&mut self.inner).poll_read(context, buffer);
        self.count += (buffer.filled().len() - before) as u64;
        result
    }
}

async fn entry(
    reader: &mut (impl AsyncBufRead + Unpin),
    marker: &str,
    name: &str,
    options: &ReadOptions,
) -> Result<FileRead> {
    let (size, modified) = entry_head(reader, marker).await?;
    let modified = modified.and_then(|at| u32::try_from(at).ok());
    let mut counted = Counted {
        inner: reader,
        count: 0,
    };
    let result =
        file_read::read_part(base_name(name), &mut counted, size, modified, options).await?;
    if result.is_whole() && counted.count != size {
        return Err(DAMAGED.into());
    }
    Ok(result)
}

/// Writes the entry's bytes to `target` on a blocking thread, as they arrive.
async fn save(reader: &mut (impl AsyncBufRead + Unpin), marker: &str, target: &Path) -> Result<()> {
    let (size, _) = entry_head(reader, marker).await?;
    let (sender, mut receiver) = tokio::sync::mpsc::channel::<Vec<u8>>(8);
    let target = target.to_path_buf();
    // Ends when `sender` is dropped: after the last byte, or when this call is given up.
    let writer = tokio::task::spawn_blocking(move || {
        let mut export = Export::begin(&target, size)?;
        while let Some(bytes) = receiver.blocking_recv() {
            export.write(&bytes)?;
        }
        export.finish()
    });
    let mut buffer = vec![0u8; 64 * 1024];
    // A read that fails leaves the file short, which the writer refuses as damaged.
    while let Ok(read) = reader.read(&mut buffer).await {
        if read == 0 || sender.send(buffer[..read].to_vec()).await.is_err() {
            break;
        }
    }
    drop(sender);
    writer.await.map_err(|_| DAMAGED)?
}

pub async fn list(
    handle: &client::Handle<Host>,
    path: &str,
    mut stop: Stop,
    progress: impl FnMut(u32),
) -> Result<Listing> {
    let marker = marker();
    let request = Request {
        operation: "list",
        path,
        entry: None,
        limit: ENTRY_LIMIT as u64,
    };
    let work = async {
        let mut open = start(handle, &request, &marker).await?;
        let channel = open.0.as_mut().expect("just opened");
        listing(
            &mut BufReader::new(channel.make_reader()),
            &marker,
            progress,
        )
        .await
    };
    // Dropping `work` closes the channel, which ends the helper on the server.
    tokio::select! {
        result = work => result,
        () = stop.wait() => Err(STOPPED.into()),
    }
}

pub async fn read(
    handle: &client::Handle<Host>,
    path: &str,
    name: &str,
    options: &ReadOptions,
) -> Result<FileRead> {
    let marker = marker();
    let request = Request {
        operation: "read",
        path,
        entry: Some(name),
        // One byte past what a tab holds, so that too large an entry is seen to be so.
        limit: file_read::LIMIT + 1,
    };
    let mut open = start(handle, &request, &marker).await?;
    let channel = open.0.as_mut().expect("just opened");
    let mut reader = BufReader::new(channel.make_reader());
    entry(&mut reader, &marker, name, options).await
}

pub async fn export(
    handle: &client::Handle<Host>,
    path: &str,
    name: &str,
    target: &Path,
) -> Result<()> {
    let marker = marker();
    let request = Request {
        operation: "read",
        path,
        entry: Some(name),
        limit: EXPORT_LIMIT + 1,
    };
    let mut open = start(handle, &request, &marker).await?;
    let channel = open.0.as_mut().expect("just opened");
    save(&mut BufReader::new(channel.make_reader()), &marker, target).await
}

// The helper is the server's side of this module, so these tests run it for real with this
// computer's `python3` and hold it to what the app's own reader says of the same file.
#[cfg(all(test, unix))]
mod tests {
    use super::super::test_archives::{ZipEntry, file, gz, tar, tar_header, zip};
    use super::super::{ENCRYPTED, local};
    use super::*;
    use crate::file_read::Content;
    use std::{path::PathBuf, process::Stdio, time::Duration};
    use tokio::{io::AsyncWriteExt, process};

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("archive-helper-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn with(&self, name: &str, bytes: &[u8]) -> PathBuf {
            let path = self.0.join(name);
            std::fs::write(&path, bytes).unwrap();
            path
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    struct Run {
        child: process::Child,
        stdin: Option<process::ChildStdin>,
        reader: BufReader<process::ChildStdout>,
        marker: String,
    }

    /// The same command line and stdin a server gets, without the login shell around it.
    async fn helper(operation: &str, path: &Path, entry: Option<&str>, limit: u64) -> Run {
        let marker = marker();
        let mut child = process::Command::new("python3")
            .args(["-c", BOOT, &HELPER.len().to_string(), &marker])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .expect("python3 is needed for the archive helper tests");
        let request = Request {
            operation,
            path: path.to_str().unwrap(),
            entry,
            limit,
        };
        let mut stdin = child.stdin.take().unwrap();
        stdin.write_all(&input(&request)).await.unwrap();
        stdin.flush().await.unwrap();
        let reader = BufReader::new(child.stdout.take().unwrap());
        Run {
            child,
            stdin: Some(stdin),
            reader,
            marker,
        }
    }
    async fn list_by_helper(path: &Path, limit: u64) -> Result<Listing> {
        let mut run = helper("list", path, None, limit).await;
        listing(&mut run.reader, &run.marker, |_| {}).await
    }
    async fn read_by_helper(path: &Path, name: &str, options: &ReadOptions) -> Result<FileRead> {
        let mut run = helper("read", path, Some(name), file_read::LIMIT + 1).await;
        entry(&mut run.reader, &run.marker, name, options).await
    }
    fn list_here(path: &Path) -> Result<Listing> {
        local::list(path, &Stop::never(), &mut |_| {})
    }
    fn text_of(read: FileRead) -> String {
        match read.content {
            Content::Text { text, .. } => text,
            other => panic!("expected text, got {other:?}"),
        }
    }

    fn mixed_zip() -> Vec<u8> {
        let (cp949, _, _) = encoding_rs::EUC_KR.encode("보고서/1분기 결과.txt");
        zip(&[
            ZipEntry::file("docs/", b""),
            ZipEntry::file("docs/readme.md", "# 제목\n".as_bytes()).deflated(),
            ZipEntry::raw(&cp949, "내용".as_bytes()),
            ZipEntry::raw("한글폴더/문서.txt".as_bytes(), b"mac"),
            ZipEntry::raw("표시.txt".as_bytes(), b"flag").utf8(),
            ZipEntry::raw(b"caf\x82\xff.txt", b"cp437"),
            ZipEntry::file("../escape.txt", b"no"),
            ZipEntry::file("/absolute.txt", b"no"),
            ZipEntry::file("dir\\name.txt", b"no"),
            ZipEntry::file("link", b"../../outside").mode(0o120_777),
            ZipEntry::file("pipe", b"").mode(0o010_644),
            ZipEntry::file("folder", b"").mode(0o040_755),
            ZipEntry::file("__MACOSX/._readme.md", b"\0\x05\x16\x07"),
            ZipEntry::file("docs/readme.md", b"second"),
            ZipEntry::file("./", b""),
        ])
    }
    fn mixed_tar() -> Vec<u8> {
        let attributes = b"\x00\x05\x16\x07\x00\x02\x00\x00Mac OS X";
        tar(|builder| {
            let folder = tar_header(b"docs/", tar::EntryType::Directory, 0);
            builder.append(&folder, &[][..]).unwrap();
            file(builder, "./docs/._readme.md", attributes);
            file(builder, "./docs/readme.md", "# 제목\n".as_bytes());
            file(builder, "._notes", b"mine, not macOS's");
            for name in [&b"../escape.txt"[..], b"/abs.txt", b"bad\xff\xfename.txt"] {
                let header = tar_header(name, tar::EntryType::Regular, 1);
                builder.append(&header, &b"x"[..]).unwrap();
            }
            let mut link = tar_header(b"link", tar::EntryType::Symlink, 0);
            link.set_link_name("../../etc/passwd").unwrap();
            link.set_cksum();
            builder.append(&link, &[][..]).unwrap();
            let pipe = tar_header(b"pipe", tar::EntryType::Fifo, 0);
            builder.append(&pipe, &[][..]).unwrap();
            file(builder, "docs/readme.md", b"second");
            let long = format!("{}/file.txt", "깊은폴더".repeat(40));
            let mut header = tar_header(b"x", tar::EntryType::Regular, 2);
            builder.append_data(&mut header, &long, &b"ok"[..]).unwrap();
        })
    }

    #[tokio::test]
    async fn the_helper_lists_what_the_app_lists() {
        let folder = Folder::new();
        for (name, bytes) in [
            ("mixed.zip", mixed_zip()),
            ("mixed.tar", mixed_tar()),
            ("mixed.tar.gz", gz(&mixed_tar())),
            ("empty.zip", zip(&[])),
        ] {
            let path = folder.with(name, &bytes);
            let here = list_here(&path).unwrap();
            let there = list_by_helper(&path, ENTRY_LIMIT as u64).await.unwrap();
            assert_eq!(there, here, "{name}");
            assert!(name == "empty.zip" || here.entries.len() >= 9, "{name}");
        }
    }

    #[tokio::test]
    async fn the_helper_reads_what_the_app_reads() {
        let folder = Folder::new();
        let options = ReadOptions::default();
        let zipped = folder.with("mixed.zip", &mixed_zip());
        for name in [
            "docs/readme.md",
            "보고서/1분기 결과.txt",
            "한글폴더/문서.txt",
        ] {
            let here = local::read(&zipped, name, &options).unwrap();
            let there = read_by_helper(&zipped, name, &options).await.unwrap();
            assert_eq!(text_of(there), text_of(here), "{name}");
        }
        for bytes in [mixed_tar(), gz(&mixed_tar())] {
            let path = folder.with("mixed", &bytes);
            for name in ["docs/readme.md", "._notes"] {
                let here = local::read(&path, name, &options).unwrap();
                let there = read_by_helper(&path, name, &options).await.unwrap();
                assert_eq!(text_of(there), text_of(here), "{name}");
            }
        }
        // Stored twice in the ZIP: both sides read the later entry.
        let twice = read_by_helper(&zipped, "docs/readme.md", &options).await;
        assert_eq!(text_of(twice.unwrap()), "second");
    }

    #[tokio::test]
    async fn the_helper_refuses_in_the_apps_words() {
        let folder = Folder::new();
        let options = ReadOptions::default();
        let path = folder.with("mixed.zip", &mixed_zip());
        for (name, message) in [
            ("none.txt", MISSING),
            ("link", NOT_A_FILE),
            ("folder", NOT_A_FILE),
            ("docs", NOT_A_FILE),
            ("__MACOSX/._readme.md", MISSING),
        ] {
            let there = read_by_helper(&path, name, &options).await;
            assert_eq!(there.err().as_deref(), Some(message.text()), "{name}");
            let here = local::read(&path, name, &options);
            assert_eq!(here.err().as_deref(), Some(message.text()), "{name}");
        }
        let locked = folder.with(
            "locked.zip",
            &zip(&[ZipEntry::file("s.txt", b"0123456789abcdef").encrypted()]),
        );
        assert_eq!(
            list_by_helper(&locked, 10).await.err().as_deref(),
            Some(ENCRYPTED.text())
        );
        let missing = list_by_helper(&folder.0.join("없음.zip"), 10).await;
        assert_eq!(missing.err().as_deref(), Some(NO_PATH.text()));
        let text = folder.with("words.zip", b"plain words");
        assert_eq!(
            list_by_helper(&text, 10).await.err().as_deref(),
            Some(DAMAGED.text())
        );
        let whole = gz(&mixed_tar());
        let cut = folder.with("cut.tar.gz", &whole[..whole.len() / 2]);
        assert_eq!(
            list_by_helper(&cut, 10).await.err().as_deref(),
            Some(DAMAGED.text())
        );
    }

    #[tokio::test]
    async fn the_helper_cuts_a_list_at_the_limit() {
        let folder = Folder::new();
        let path = folder.with(
            "many.tar",
            &tar(|builder| {
                for index in 0..1100 {
                    file(builder, &format!("f{index}"), b"");
                }
            }),
        );
        let mut run = helper("list", &path, None, 1000).await;
        let mut reports = Vec::new();
        let cut = listing(&mut run.reader, &run.marker, |count| reports.push(count)).await;
        let cut = cut.unwrap();
        assert_eq!((cut.entries.len(), cut.truncated), (1000, true));
        assert_eq!(reports, [500, 1000]);
        let whole = list_by_helper(&path, 1100).await.unwrap();
        assert_eq!((whole.entries.len(), whole.truncated), (1100, false));
    }

    #[tokio::test]
    async fn an_entry_that_lies_about_its_size_is_damaged_not_trusted() {
        let folder = Folder::new();
        let options = ReadOptions::default();
        let real = vec![b'a'; 300_000];
        let bomb = folder.with(
            "bomb.zip",
            &zip(&[ZipEntry::file("bomb.txt", &real).deflated().declaring(16)]),
        );
        match read_by_helper(&bomb, "bomb.txt", &options).await {
            Ok(result) => assert!(text_of(result).len() <= 16),
            Err(message) => assert_eq!(message, DAMAGED.text()),
        }
        let short = folder.with(
            "short.zip",
            &zip(&[ZipEntry::file("short.txt", b"tiny").declaring(4096)]),
        );
        let result = read_by_helper(&short, "short.txt", &options).await;
        assert_eq!(result.err().as_deref(), Some(DAMAGED.text()));
        let huge = folder.with(
            "huge.zip",
            &zip(&[ZipEntry::file("huge.txt", b"tiny").declaring(u32::MAX)]),
        );
        let result = read_by_helper(&huge, "huge.txt", &options).await.unwrap();
        assert_eq!(result.content, Content::TooLarge);
    }

    #[tokio::test]
    async fn the_helper_saves_an_entry_byte_for_byte() {
        let folder = Folder::new();
        let bytes: Vec<u8> = (0..200_000u32).map(|at| (at % 251) as u8).collect();
        let path = folder.with(
            "raw.tar.gz",
            &gz(&tar(|builder| file(builder, "dir/raw.bin", &bytes))),
        );
        let target = folder.0.join("saved.bin");
        let mut run = helper("read", &path, Some("dir/raw.bin"), EXPORT_LIMIT + 1).await;
        save(&mut run.reader, &run.marker, &target).await.unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), bytes);
        // Cut short by the limit: nothing takes the place of what was saved before.
        let mut run = helper("read", &path, Some("dir/raw.bin"), 1000).await;
        let cut = save(&mut run.reader, &run.marker, &target).await;
        assert_eq!(cut.err().as_deref(), Some(DAMAGED.text()));
        assert_eq!(std::fs::read(&target).unwrap(), bytes);
    }

    #[tokio::test]
    async fn output_before_the_helper_is_skipped_and_no_helper_is_said() {
        let noisy = b"Welcome to the server\r\nlast login: today\nMARK\n{\"t\":\"done\",\"truncated\":false,\"localTimes\":true}\n";
        let listed = listing(&mut &noisy[..], "MARK", |_| {}).await.unwrap();
        assert!(listed.local_times && listed.entries.is_empty());
        let absent = b"sh: python3: command not found\n";
        let failed = listing(&mut &absent[..], "MARK", |_| {}).await;
        assert_eq!(failed.err().as_deref(), Some(NO_PYTHON.text()));
        let silent = listing(&mut &b""[..], "MARK", |_| {}).await;
        assert_eq!(silent.err().as_deref(), Some(NO_PYTHON.text()));
        let unknown = b"MARK\n{\"t\":\"failed\",\"error\":\"somethingNew\"}\n";
        let failed = listing(&mut &unknown[..], "MARK", |_| {}).await;
        assert_eq!(failed.err().as_deref(), Some(DAMAGED.text()));
    }

    #[tokio::test]
    async fn the_helper_ends_when_its_input_closes() {
        let folder = Folder::new();
        // Opening a pipe nobody writes to never returns: a read that prints nothing, for ever.
        let pipe = folder.0.join("never.tar");
        let made = std::process::Command::new("mkfifo").arg(&pipe).status();
        assert!(made.unwrap().success());
        let mut run = helper("list", &pipe, None, 10).await;
        after_marker(&mut run.reader, &run.marker).await.unwrap();
        let running = tokio::time::timeout(Duration::from_millis(300), run.child.wait()).await;
        assert!(running.is_err(), "the helper should still be waiting");
        drop(run.stdin.take());
        let ended = tokio::time::timeout(Duration::from_secs(10), run.child.wait()).await;
        assert_eq!(ended.unwrap().unwrap().code(), Some(3));
    }
}

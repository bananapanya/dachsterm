//! Archives that are files of this computer. Everything here blocks, so it runs on a blocking
//! thread.
use super::{
    DAMAGED, DENIED, ENTRY_LIMIT, EXPORT_LIMIT, Listing, NO_PATH, NOT_ARCHIVE, NOT_SAVED, Stop,
    TOO_LARGE_TO_EXPORT, base_name,
    name::{self, Container},
    tar_archive, zip_archive,
};
use crate::{
    file_read::{self, FileRead, ReadOptions},
    storage::Result,
};
use flate2::read::MultiGzDecoder;
use std::{
    fs::File,
    io::{self, BufReader, Read, Seek, SeekFrom, Write},
    path::Path,
    pin::{Pin, pin},
    task::{Context, Poll, Waker},
};
use tokio::io::{AsyncRead, ReadBuf};

/// A reader that fails once the user asked to stop, so a long skip through a `tar.gz` ends at its
/// next read instead of at the next entry.
struct Watched<R> {
    inner: R,
    stop: Stop,
}

impl<R: Read> Read for Watched<R> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if self.stop.asked() {
            return Err(io::Error::other("stopped"));
        }
        self.inner.read(buffer)
    }
}

impl<R: Seek> Seek for Watched<R> {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        self.inner.seek(to)
    }
}

fn open(path: &Path) -> Result<(BufReader<File>, Container)> {
    let metadata = std::fs::metadata(path).map_err(|_| NO_PATH)?;
    if !metadata.is_file() {
        return Err(NOT_ARCHIVE.into());
    }
    let mut file = File::open(path).map_err(|_| DENIED)?;
    let mut head = Vec::new();
    (&mut file)
        .take(512)
        .read_to_end(&mut head)
        .map_err(|_| DAMAGED)?;
    file.rewind().map_err(|_| DAMAGED)?;
    let container = name::container(&head).ok_or(NOT_ARCHIVE)?;
    Ok((BufReader::new(file), container))
}

pub fn list(path: &Path, stop: &Stop, progress: &mut dyn FnMut(u32)) -> Result<Listing> {
    let (file, container) = open(path)?;
    let watched = Watched {
        inner: file,
        stop: stop.clone(),
    };
    let failed = || {
        if stop.asked() {
            super::STOPPED
        } else {
            DAMAGED
        }
    };
    match container {
        // A ZIP's directory is read at once, so there is nothing long to stop.
        Container::Zip => zip_archive::list(watched.inner, ENTRY_LIMIT),
        Container::Tar => {
            let mut archive = tar::Archive::new(watched);
            let entries = archive.entries_with_seek().map_err(|_| failed())?;
            tar_archive::list(entries, ENTRY_LIMIT, stop, progress)
        }
        Container::TarGz => {
            let mut archive = tar::Archive::new(MultiGzDecoder::new(watched));
            let entries = archive.entries().map_err(|_| failed())?;
            tar_archive::list(entries, ENTRY_LIMIT, stop, progress)
        }
    }
}

fn with_entry<T>(
    path: &Path,
    wanted: &str,
    then: impl FnOnce(&mut dyn Read, u64, Option<i64>) -> Result<T>,
) -> Result<T> {
    let (file, container) = open(path)?;
    match container {
        Container::Zip => zip_archive::with_entry(file, wanted, then),
        Container::Tar => {
            let mut archive = tar::Archive::new(file);
            let entries = archive.entries_with_seek().map_err(|_| DAMAGED)?;
            tar_archive::with_entry(entries, wanted, then)
        }
        Container::TarGz => {
            let mut archive = tar::Archive::new(MultiGzDecoder::new(file));
            let entries = archive.entries().map_err(|_| DAMAGED)?;
            tar_archive::with_entry(entries, wanted, then)
        }
    }
}

/// A blocking reader where an async one is asked for. Its reads are over when `poll_read` returns.
struct Blocking<'a> {
    reader: &'a mut dyn Read,
    count: u64,
}

impl AsyncRead for Blocking<'_> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        _: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let read = self.reader.read(buffer.initialize_unfilled())?;
        buffer.advance(read);
        self.count += read as u64;
        Poll::Ready(Ok(()))
    }
}

/// Runs a future whose only waiting is `Blocking`'s reads, so each `poll` moves it on.
fn finish<T>(future: impl Future<Output = T>) -> T {
    let mut future = pin!(future);
    let mut context = Context::from_waker(Waker::noop());
    loop {
        if let Poll::Ready(value) = future.as_mut().poll(&mut context) {
            return value;
        }
    }
}

pub fn read(path: &Path, entry: &str, options: &ReadOptions) -> Result<FileRead> {
    with_entry(path, entry, |reader, size, modified| {
        let modified = modified.and_then(|at| u32::try_from(at).ok());
        let mut bytes = Blocking { reader, count: 0 };
        let part = file_read::read_part(base_name(entry), &mut bytes, size, modified, options);
        let result = finish(part)?;
        // A ZIP entry can hold fewer bytes than it declares. What a tab shows is the whole entry.
        if result.is_whole() && bytes.count != size {
            return Err(DAMAGED.into());
        }
        Ok(result)
    })
}

/// A file being exported. It takes the target's place only once every byte is in it, so a failed
/// export leaves what was there.
pub(super) struct Export<'a> {
    part: tempfile::NamedTempFile,
    target: &'a Path,
    size: u64,
    written: u64,
}

impl<'a> Export<'a> {
    pub fn begin(target: &'a Path, size: u64) -> Result<Self> {
        if size > EXPORT_LIMIT {
            return Err(TOO_LARGE_TO_EXPORT.into());
        }
        let folder = target.parent().ok_or(NOT_SAVED)?;
        let part = tempfile::NamedTempFile::new_in(folder).map_err(|_| NOT_SAVED)?;
        Ok(Self {
            part,
            target,
            size,
            written: 0,
        })
    }
    /// More than the entry declared is a damaged archive, not a reason to fill the disk.
    pub fn write(&mut self, bytes: &[u8]) -> Result<()> {
        self.written += bytes.len() as u64;
        if self.written > self.size {
            return Err(DAMAGED.into());
        }
        self.part.write_all(bytes).map_err(|_| NOT_SAVED.into())
    }
    pub fn finish(self) -> Result<()> {
        if self.written != self.size {
            return Err(DAMAGED.into());
        }
        self.part.persist(self.target).map_err(|_| NOT_SAVED)?;
        Ok(())
    }
}

pub fn export(path: &Path, entry: &str, target: &Path) -> Result<()> {
    with_entry(path, entry, |reader, size, _| {
        let mut export = Export::begin(target, size)?;
        let mut buffer = vec![0u8; 64 * 1024];
        loop {
            let read = reader.read(&mut buffer).map_err(|_| DAMAGED)?;
            if read == 0 {
                return export.finish();
            }
            export.write(&buffer[..read])?;
        }
    })
}

#[cfg(test)]
mod tests {
    use super::super::test_archives::{ZipEntry, file, gz, tar, zip};
    use super::super::{ENCRYPTED, EntryKind, MISSING};
    use super::*;
    use crate::file_read::Content;

    struct Folder(std::path::PathBuf);
    impl Folder {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("archive-view-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn with(&self, name: &str, bytes: &[u8]) -> std::path::PathBuf {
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

    fn listed(path: &Path) -> Result<Listing> {
        list(path, &Stop::never(), &mut |_| {})
    }
    fn content(path: &Path, entry: &str) -> Content {
        read(path, entry, &ReadOptions::default()).unwrap().content
    }
    fn text_of(content: Content) -> String {
        match content {
            Content::Text { text, .. } => text,
            other => panic!("expected text, got {other:?}"),
        }
    }
    fn sample_tar() -> Vec<u8> {
        tar(|builder| {
            file(builder, "docs/readme.md", "# 제목\n".as_bytes());
            file(builder, "pixel.png", b"\x89PNG\r\n\x1a\nrest");
            file(builder, "inner.zip", &zip(&[ZipEntry::file("x", b"y")]));
        })
    }

    #[test]
    fn each_container_is_listed_from_a_file_whatever_it_is_called() {
        let folder = Folder::new();
        let zipped = folder.with(
            "a.dat",
            &zip(&[ZipEntry::file("docs/readme.md", b"# zip\n")]),
        );
        let plain = folder.with("b.dat", &sample_tar());
        let packed = folder.with("c.dat", &gz(&sample_tar()));
        assert!(listed(&zipped).unwrap().local_times);
        for path in [&plain, &packed] {
            let listing = listed(path).unwrap();
            assert!(!listing.local_times);
            assert_eq!(listing.entries.len(), 3);
            assert_eq!(listing.entries[0].kind, EntryKind::File);
        }
    }

    #[test]
    fn an_entry_is_read_the_way_a_file_is() {
        let folder = Folder::new();
        for bytes in [sample_tar(), gz(&sample_tar())] {
            let path = folder.with("sample", &bytes);
            assert_eq!(text_of(content(&path, "docs/readme.md")), "# 제목\n");
            assert!(matches!(
                content(&path, "pixel.png"),
                Content::Image { mime, .. } if mime == "image/png"
            ));
            // An archive inside an archive is not opened in place.
            assert_eq!(
                content(&path, "inner.zip"),
                Content::Binary {
                    format: "ZIP 압축".into()
                }
            );
        }
        let zipped = folder.with(
            "a.zip",
            &zip(&[
                ZipEntry::file("big.log", &vec![b'a'; 3 * 1024 * 1024]).deflated(),
                ZipEntry::file("cp949.txt", &encoding_rs::EUC_KR.encode("한글").0),
            ]),
        );
        assert_eq!(content(&zipped, "big.log"), Content::Large);
        let agreed: ReadOptions = serde_json::from_str(r#"{"large":true}"#).unwrap();
        let opened = read(&zipped, "big.log", &agreed).unwrap();
        assert_eq!(text_of(opened.content).len(), 3 * 1024 * 1024);
        let korean: ReadOptions = serde_json::from_str(r#"{"encoding":"euc-kr"}"#).unwrap();
        let decoded = read(&zipped, "cp949.txt", &korean).unwrap();
        assert_eq!(text_of(decoded.content), "한글");
    }

    #[test]
    fn a_declared_size_past_the_limit_is_refused_without_reading() {
        let folder = Folder::new();
        let path = folder.with(
            "a.zip",
            &zip(&[ZipEntry::file("huge.txt", b"tiny").declaring(u32::MAX)]),
        );
        assert_eq!(listed(&path).unwrap().entries[0].size, u64::from(u32::MAX));
        assert_eq!(content(&path, "huge.txt"), Content::TooLarge);
    }

    #[test]
    fn an_entry_that_unpacks_past_what_it_declares_stays_within_it() {
        let folder = Folder::new();
        let real = vec![b'a'; 4 * 1024 * 1024];
        let path = folder.with(
            "a.zip",
            &zip(&[ZipEntry::file("bomb.txt", &real).deflated().declaring(16)]),
        );
        // Sixteen bytes at most, or a refusal: never the four megabytes behind them.
        match read(&path, "bomb.txt", &ReadOptions::default()) {
            Ok(result) => assert!(text_of(result.content).len() <= 16),
            Err(message) => assert_eq!(message, DAMAGED.text()),
        }
        // Fewer bytes than declared are not shown as if they were the whole entry.
        let short = folder.with(
            "short.zip",
            &zip(&[ZipEntry::file("short.txt", b"tiny").declaring(4096)]),
        );
        let result = read(&short, "short.txt", &ReadOptions::default());
        assert_eq!(result.err().as_deref(), Some(DAMAGED.text()));
    }

    #[test]
    fn what_cannot_be_looked_into_says_why() {
        let folder = Folder::new();
        assert_eq!(
            listed(&folder.0.join("없음.zip")).err().as_deref(),
            Some(NO_PATH.text())
        );
        assert_eq!(listed(&folder.0).err().as_deref(), Some(NOT_ARCHIVE.text()));
        let text = folder.with("a.zip", b"plain words");
        assert_eq!(listed(&text).err().as_deref(), Some(NOT_ARCHIVE.text()));
        let locked = folder.with(
            "locked.zip",
            &zip(&[ZipEntry::file("s.txt", b"0123456789abcdef").encrypted()]),
        );
        assert_eq!(listed(&locked).err().as_deref(), Some(ENCRYPTED.text()));
        let plain = folder.with("a.tar", &sample_tar());
        assert_eq!(
            read(&plain, "missing.txt", &ReadOptions::default())
                .err()
                .as_deref(),
            Some(MISSING.text())
        );
    }

    #[test]
    fn a_stopped_listing_ends_at_its_next_read() {
        let folder = Folder::new();
        let path = folder.with("a.tar.gz", &gz(&sample_tar()));
        let (_sender, receiver) = tokio::sync::watch::channel(true);
        let stopped = list(&path, &Stop(receiver), &mut |_| {});
        assert_eq!(stopped.err().as_deref(), Some(super::super::STOPPED.text()));
    }

    #[test]
    fn an_entry_is_exported_whole_or_not_at_all() {
        let folder = Folder::new();
        let bytes = [0u8, 159, 146, 150, 255, 10];
        let archive = folder.with("a.zip", &zip(&[ZipEntry::file("raw.bin", &bytes)]));
        let target = folder.0.join("내보낸 파일.bin");
        export(&archive, "raw.bin", &target).unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), bytes);
        // A failed export leaves what was there, and no part file beside it.
        let short = folder.with(
            "short.zip",
            &zip(&[ZipEntry::file("raw.bin", b"abc").declaring(100)]),
        );
        assert!(export(&short, "raw.bin", &target).is_err());
        assert_eq!(std::fs::read(&target).unwrap(), bytes);
        let huge = folder.with(
            "huge.zip",
            &zip(&[ZipEntry::file("raw.bin", b"abc").declaring(u32::MAX)]),
        );
        assert_eq!(
            export(&huge, "raw.bin", &target).err().as_deref(),
            Some(TOO_LARGE_TO_EXPORT.text())
        );
        let left: Vec<_> = std::fs::read_dir(&folder.0)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(left.len(), 4, "{left:?}");
    }
}

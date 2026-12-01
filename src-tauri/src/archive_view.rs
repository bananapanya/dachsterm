//! Looking inside an archive without unpacking it: the list of what it holds, and one entry read
//! the way a file tab reads a file. A file of this computer is read here; a server's is read on the
//! server by `archive_helper.py`, so the archive is never downloaded. Nothing is ever written into
//! an archive.
use crate::{
    AppState,
    file_read::{FileRead, ReadOptions},
    local_files,
    source::Source,
    ssh::Connections,
    storage::Result,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{State, ipc::Channel};
use tokio::sync::watch;

mod local;
mod name;
mod remote;
mod tar_archive;
#[cfg(test)]
mod test_archives;
mod zip_archive;

pub(crate) use name::format;

/// How many entries a list holds. Past this the list says it was cut.
const ENTRY_LIMIT: usize = 50_000;
/// The most one exported entry may hold.
const EXPORT_LIMIT: u64 = 2 * 1024 * 1024 * 1024;
/// A `tar.gz` has no index, so listing it reads all of it.
const LIST_TIMEOUT: Duration = Duration::from_secs(600);
const READ_TIMEOUT: Duration = Duration::from_secs(120);
const EXPORT_TIMEOUT: Duration = Duration::from_secs(600);

pub const ENCRYPTED: &str = "암호가 걸린 압축 파일은 볼 수 없습니다.";
pub const DAMAGED: &str =
    "압축 파일을 읽지 못했습니다. 파일이 손상됐거나 지원하지 않는 형식입니다.";
pub const NOT_ARCHIVE: &str = "이 파일은 안을 볼 수 있는 압축 형식이 아닙니다.";
pub const UNSUPPORTED_METHOD: &str = "이 압축 방식은 지원하지 않습니다.";
pub const MISSING: &str = "압축 파일에서 이 항목을 찾을 수 없습니다.";
pub const NOT_A_FILE: &str = "폴더나 링크 항목은 열 수 없습니다.";
pub const NO_PATH: &str = "경로를 찾을 수 없습니다.";
pub const DENIED: &str = "파일을 열 수 없습니다. 권한을 확인하세요.";
pub const STOPPED: &str = "압축 파일 읽기를 중지했습니다.";
pub const NO_PYTHON: &str = "서버에서 압축 파일 안을 보려면 서버에 Python 3이 필요합니다.";
pub const TOO_LARGE_TO_EXPORT: &str =
    "2GiB를 넘는 항목은 내보낼 수 없습니다. 압축을 풀어서 쓰세요.";
const FTP: &str = "FTP 연결에서는 압축 파일 안을 볼 수 없습니다.";
const TIMED_OUT: &str = "압축 파일을 읽는 시간이 초과되었습니다.";
const NOT_SAVED: &str =
    "내보낸 파일을 저장하지 못했습니다. 저장할 폴더의 권한과 남은 공간을 확인하세요.";

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum EntryKind {
    File,
    Directory,
    /// A symbolic or hard link. It is listed and never followed.
    Link,
    /// A device, a pipe or a socket.
    Special,
    /// The name is not a path inside the archive. `name` is then only what to show.
    Unsafe,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// The path inside the archive, with `/` between its parts.
    pub name: String,
    pub kind: EntryKind,
    pub size: u64,
    /// Seconds since 1970. See `Listing::local_times`.
    pub modified: Option<i64>,
}

#[derive(Serialize, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub entries: Vec<Entry>,
    /// The archive holds more entries than `entries` does.
    pub truncated: bool,
    /// A ZIP records the clock of whoever made it, with no zone. Its times are that clock read as
    /// UTC, so the window shows them without converting.
    pub local_times: bool,
}

/// What a row is, from the entry's name as stored. `None` for the archive's own root.
fn entry(stored: &str, kind: EntryKind, size: u64, modified: Option<i64>) -> Option<Entry> {
    let (name, kind) = match name::safe_name(stored) {
        None => (name::shown(stored), EntryKind::Unsafe),
        Some(root) if root == "." => return None,
        Some(name) => (name, kind),
    };
    let size = if kind == EntryKind::File { size } else { 0 };
    Some(Entry {
        name,
        kind,
        size,
        modified,
    })
}

/// A list being filled. A path that comes twice keeps its first entry, which is also the one a
/// read finds, so that a `tar.gz` read can stop there. Unpacking would leave the last one.
struct Collector {
    listing: Listing,
    names: HashSet<String>,
    limit: usize,
}

impl Collector {
    fn new(limit: usize, local_times: bool) -> Self {
        Self {
            listing: Listing {
                local_times,
                ..Listing::default()
            },
            names: HashSet::new(),
            limit,
        }
    }
    /// False once the list is full, when there is no use in reading further.
    fn add(&mut self, entry: Entry) -> bool {
        if entry.kind != EntryKind::Unsafe && self.names.contains(&entry.name) {
            return true;
        }
        if self.listing.entries.len() >= self.limit {
            self.listing.truncated = true;
            return false;
        }
        self.names.insert(entry.name.clone());
        self.listing.entries.push(entry);
        true
    }
}

/// Whether the user asked a listing to stop.
#[derive(Clone)]
pub struct Stop(watch::Receiver<bool>);

impl Stop {
    /// For a read nothing can stop.
    pub fn never() -> Self {
        Self(watch::Sender::new(false).subscribe())
    }
    /// A stop and what asks for it, by sending `true`.
    pub fn signal() -> (Arc<watch::Sender<bool>>, Self) {
        let signal = Arc::new(watch::Sender::new(false));
        let stop = Self(signal.subscribe());
        (signal, stop)
    }
    fn asked(&self) -> bool {
        *self.0.borrow()
    }
    async fn wait(&mut self) {
        // Without a sender nobody can ask any more.
        if self.0.wait_for(|asked| *asked).await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

/// Listings in progress, so `archive_cancel` can reach one. An entry lasts as long as its listing.
#[derive(Default)]
pub struct Scans(Mutex<HashMap<String, Arc<watch::Sender<bool>>>>);

struct Scan<'a> {
    scans: &'a Scans,
    id: String,
    signal: Arc<watch::Sender<bool>>,
}

impl Scans {
    /// A tab lists one archive at a time: starting again stops what it started before.
    fn begin(&self, id: String) -> (Stop, Scan<'_>) {
        let (signal, stop) = Stop::signal();
        if let Some(old) = self.0.lock().unwrap().insert(id.clone(), signal.clone()) {
            old.send_replace(true);
        }
        let scan = Scan {
            scans: self,
            id,
            signal,
        };
        (stop, scan)
    }
    fn cancel(&self, id: &str) {
        if let Some(signal) = self.0.lock().unwrap().get(id) {
            signal.send_replace(true);
        }
    }
}

impl Drop for Scan<'_> {
    fn drop(&mut self) {
        let mut scans = self.scans.0.lock().unwrap();
        if scans
            .get(&self.id)
            .is_some_and(|current| Arc::ptr_eq(current, &self.signal))
        {
            scans.remove(&self.id);
        }
    }
}

fn local_path(state: &AppState, target_id: &str, path: &str) -> Result<PathBuf> {
    let target = state.locals.target(target_id)?;
    local_files::native_path(&target, path)
}

/// The entry's name as a list gave it. Anything else names no entry.
fn wanted(entry: &str) -> Result<()> {
    if name::safe_name(entry).as_deref() == Some(entry) && entry != "." {
        Ok(())
    } else {
        Err(MISSING.into())
    }
}

fn base_name(entry: &str) -> &str {
    entry.rsplit('/').next().unwrap_or(entry)
}

/// What a server's archive holds. `progress` is told how many entries have come so far.
pub async fn remote_list(
    connections: &Connections,
    id: &str,
    path: &str,
    stop: Stop,
    progress: impl FnMut(u32),
) -> Result<Listing> {
    crate::sftp::path(path)?;
    let handle = connections.handle(id)?;
    remote::list(&handle, path, stop, progress).await
}

/// One entry of a server's archive, read on the server.
pub async fn remote_entry(
    connections: &Connections,
    id: &str,
    path: &str,
    entry: &str,
    options: &ReadOptions,
) -> Result<FileRead> {
    crate::sftp::path(path)?;
    wanted(entry)?;
    let handle = connections.handle(id)?;
    remote::read(&handle, path, entry, options).await
}

/// Saves one entry of a server's archive as a file of this computer.
pub async fn remote_export(
    connections: &Connections,
    id: &str,
    path: &str,
    entry: &str,
    target: &std::path::Path,
) -> Result<()> {
    crate::sftp::path(path)?;
    wanted(entry)?;
    let handle = connections.handle(id)?;
    remote::export(&handle, path, entry, target).await
}

async fn list(
    state: &AppState,
    source: &Source,
    path: &str,
    stop: Stop,
    progress: impl FnMut(u32) + Send + 'static,
) -> Result<Listing> {
    match source {
        Source::Local { target_id } => {
            let native = local_path(state, target_id, path)?;
            let mut progress = progress;
            local_files::blocking(move || local::list(&native, &stop, &mut progress)).await
        }
        Source::Ssh { connection_id } => {
            remote_list(&state.connections, connection_id, path, stop, progress).await
        }
        Source::Ftp { .. } => Err(FTP.into()),
    }
}

/// Lists what an archive holds. `id` is the tab's, for `archive_cancel`.
#[tauri::command]
pub async fn archive_list(
    state: State<'_, AppState>,
    scans: State<'_, Scans>,
    id: String,
    source: Source,
    path: String,
    on_progress: Channel<u32>,
) -> Result<Listing> {
    if id.is_empty() || id.len() > 64 {
        return Err("압축 파일 요청을 확인하세요.".into());
    }
    let (stop, _scan) = scans.begin(id);
    let progress = move |count| {
        // A closed tab no longer listens; the list itself is still returned to whoever asked.
        let _ = on_progress.send(count);
    };
    tokio::time::timeout(
        LIST_TIMEOUT,
        list(state.inner(), &source, &path, stop, progress),
    )
    .await
    .map_err(|_| TIMED_OUT)?
}

/// Stops the listing a tab started. One that has already ended is left alone.
#[tauri::command]
pub fn archive_cancel(scans: State<'_, Scans>, id: String) {
    scans.cancel(&id);
}

/// Reads one entry as `file_read` reads a file: the same kinds, the same limits.
#[tauri::command]
pub async fn archive_entry_read(
    state: State<'_, AppState>,
    source: Source,
    path: String,
    entry: String,
    options: Option<ReadOptions>,
) -> Result<FileRead> {
    wanted(&entry)?;
    let options = options.unwrap_or_default();
    let reading = async {
        match &source {
            Source::Local { target_id } => {
                let native = local_path(state.inner(), target_id, &path)?;
                local_files::blocking(move || local::read(&native, &entry, &options)).await
            }
            Source::Ssh { connection_id } => {
                remote_entry(&state.connections, connection_id, &path, &entry, &options).await
            }
            Source::Ftp { .. } => Err(FTP.into()),
        }
    };
    tokio::time::timeout(READ_TIMEOUT, reading)
        .await
        .map_err(|_| TIMED_OUT)?
}

/// Saves one entry as a file of this computer, where the user says. `None` when the save dialog
/// was closed; otherwise where it went.
#[tauri::command]
pub async fn archive_entry_export(
    state: State<'_, AppState>,
    source: Source,
    path: String,
    entry: String,
) -> Result<Option<String>> {
    wanted(&entry)?;
    if matches!(source, Source::Ftp { .. }) {
        return Err(FTP.into());
    }
    let Some(chosen) = rfd::AsyncFileDialog::new()
        .set_title("항목 내보내기")
        .set_file_name(base_name(&entry))
        .save_file()
        .await
    else {
        return Ok(None);
    };
    let target = chosen.path().to_path_buf();
    let saved = target.to_string_lossy().into_owned();
    let writing = async {
        match &source {
            Source::Local { target_id } => {
                let native = local_path(state.inner(), target_id, &path)?;
                local_files::blocking(move || local::export(&native, &entry, &target)).await
            }
            Source::Ssh { connection_id } => {
                remote_export(&state.connections, connection_id, &path, &entry, &target).await
            }
            Source::Ftp { .. } => Err(FTP.into()),
        }
    };
    tokio::time::timeout(EXPORT_TIMEOUT, writing)
        .await
        .map_err(|_| TIMED_OUT)??;
    Ok(Some(saved))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(name: &str) -> Entry {
        entry(name, EntryKind::File, 3, Some(10)).unwrap()
    }

    #[test]
    fn a_row_comes_from_the_stored_name() {
        assert_eq!(
            file("./a//b.txt"),
            Entry {
                name: "a/b.txt".into(),
                kind: EntryKind::File,
                size: 3,
                modified: Some(10),
            }
        );
        assert_eq!(entry("./", EntryKind::Directory, 0, None), None);
        let folder = entry("a/", EntryKind::Directory, 4096, None).unwrap();
        assert_eq!((folder.name.as_str(), folder.size), ("a", 0));
    }

    #[test]
    fn a_name_that_is_no_path_becomes_a_row_that_cannot_be_opened() {
        let row = file("../../etc/passwd");
        assert_eq!(
            (row.name.as_str(), row.kind, row.size),
            ("../../etc/passwd", EntryKind::Unsafe, 0)
        );
        assert_eq!(wanted("../../etc/passwd").err().as_deref(), Some(MISSING));
        assert_eq!(wanted("/etc/passwd").err().as_deref(), Some(MISSING));
        assert_eq!(wanted("a//b").err().as_deref(), Some(MISSING));
        assert_eq!(wanted(".").err().as_deref(), Some(MISSING));
        assert!(wanted("a/b.txt").is_ok());
    }

    #[test]
    fn a_list_stops_at_its_limit_and_says_so() {
        let mut list = Collector::new(2, false);
        assert!(list.add(file("a")));
        assert!(list.add(file("b")));
        assert!(!list.listing.truncated);
        assert!(!list.add(file("c")));
        assert!(list.listing.truncated);
        assert_eq!(list.listing.entries.len(), 2);
    }

    #[test]
    fn a_name_that_comes_twice_is_listed_once() {
        let mut list = Collector::new(10, false);
        assert!(list.add(file("a")));
        assert!(list.add(entry("./a", EntryKind::File, 9, None).unwrap()));
        assert_eq!(list.listing.entries, vec![file("a")]);
        // Refused names are only shown, so each is kept.
        assert!(list.add(file("../x")));
        assert!(list.add(file("../x")));
        assert_eq!(list.listing.entries.len(), 3);
    }

    #[test]
    fn starting_again_stops_the_listing_before_it() {
        let scans = Scans::default();
        let (first, first_scan) = scans.begin("tab".into());
        assert!(!first.asked());
        let (second, second_scan) = scans.begin("tab".into());
        assert!(first.asked());
        assert!(!second.asked());
        // The older listing ending must not take the newer one's entry with it.
        drop(first_scan);
        scans.cancel("tab");
        assert!(second.asked());
        drop(second_scan);
        assert!(scans.0.lock().unwrap().is_empty());
        scans.cancel("tab");
        assert!(!Stop::never().asked());
    }

    #[test]
    fn the_window_gets_camel_case_rows() {
        let listing = Listing {
            entries: vec![file("a")],
            truncated: true,
            local_times: true,
        };
        let value = serde_json::to_value(&listing).unwrap();
        assert_eq!(value["entries"][0]["kind"], "file");
        assert_eq!(value["entries"][0]["modified"], 10);
        assert_eq!(value["localTimes"], true);
        assert_eq!(value["truncated"], true);
    }
}

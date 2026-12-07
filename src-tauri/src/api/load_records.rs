//! Portable scenario definitions and private, bounded performance run records.
use super::{collection, commands::with_collection_state, files, registered};
use crate::{AppState, failure::disk, storage::Result};
use flate2::{Compression, read::GzDecoder, write::GzEncoder};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};
use tempfile::NamedTempFile;
use uuid::Uuid;

const INVALID: crate::ui_text::MessageKey = files::INVALID_METADATA;
const MAX_RECORD: usize = 64 * 1024 * 1024;

fn dir(root: &Path, name: &str) -> Result<PathBuf> {
    let path = root.join(name);
    match fs::create_dir(&path) {
        Ok(()) => (),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => (),
        Err(e) => return Err(disk(e)),
    }
    let meta = fs::symlink_metadata(&path).map_err(disk)?;
    if !meta.is_dir() || files::is_link(&meta) {
        return Err(files::INVALID_TARGET.into());
    }
    Ok(path)
}
fn scope(state: &AppState, root: &str) -> Result<PathBuf> {
    let (key, _) = collection::identity(&registered(&state.store, root)?)?;
    dir(&dir(&dir(&state.directory, "api")?, &key)?, "load-results")
}
fn uuid(id: &str) -> Result<String> {
    Uuid::parse_str(id)
        .map(|u| u.to_string())
        .map_err(|_| INVALID.into())
}
pub(super) fn raw_file(state: &AppState, root: &str, id: &str) -> Result<PathBuf> {
    Ok(scope(state, root)?.join(format!("{}.samples.csv", uuid(id)?)))
}
fn read_list(dir: &Path, suffix: &str) -> Result<Vec<String>> {
    let mut names = Vec::new();
    for f in fs::read_dir(dir).map_err(disk)? {
        let f = f.map_err(disk)?;
        if f.file_type().map_err(disk)?.is_file()
            && let Some(n) = f.file_name().to_str().and_then(|s| s.strip_suffix(suffix))
        {
            names.push(n.to_owned());
        }
    }
    names.sort();
    Ok(names)
}
fn def_path(dir: &Path, name: &str) -> Result<PathBuf> {
    files::validate_name(name)?;
    let filename = format!("{name}.load.json");
    files::validate_name(&filename)?;
    Ok(dir.join(filename))
}
fn snapshot(path: &Path) -> Result<Value> {
    let bytes = files::metadata_prefix(path)?;
    let document = super::load::definition(&files::decode_json(&bytes)?)?;
    Ok(json!({"document":document,"revision":format!("{:x}",Sha256::digest(bytes))}))
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Query {
    List,
    Read {
        name: String,
    },
    Save {
        name: String,
        document: Value,
        revision: Option<String>,
        #[serde(rename = "uniqueName")]
        unique_name: Option<bool>,
    },
    History {
        name: String,
    },
    Result {
        id: String,
    },
    Baseline {
        name: String,
        id: Option<String>,
    },
}
fn baselines(path: &Path) -> Result<Value> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(json!({"format":1,"runs":{}})),
        _ => files::read_json(path),
    }
}
pub(super) fn baseline(state: &AppState, root: &str, name: &str) -> Result<Value> {
    let home = scope(state, root)?;
    let map = baselines(&home.join("baseline.json"))?;
    let id = uuid(
        map["runs"][name]
            .as_str()
            .ok_or(crate::ui_text::MessageKey::NATIVE_API_LOAD_BASELINE)?,
    )?;
    files::read_json(&home.join(format!("{id}.summary.json")))
}
#[tauri::command]
pub async fn api_load_catalog(app: AppHandle, root: String, query: Query) -> Result<Value> {
    with_collection_state(app, move |state| catalog(state, &root, query)).await
}
fn catalog(state: &AppState, root: &str, query: Query) -> Result<Value> {
    let collection = registered(&state.store, root)?;
    match query {
        Query::List => {
            let path = collection.join("loads");
            match fs::symlink_metadata(&path) {
                Err(e) if e.kind() == ErrorKind::NotFound => Ok(json!([])),
                Ok(m) if m.is_dir() && !files::is_link(&m) => {
                    Ok(json!(read_list(&path, ".load.json")?))
                }
                _ => Err(files::INVALID_TARGET.into()),
            }
        }
        Query::Read { name } => snapshot(&def_path(&dir(&collection, "loads")?, &name)?),
        Query::Save {
            name,
            document,
            revision,
            unique_name,
        } => {
            let document = super::load::definition(&document)?;
            let dir = dir(&collection, "loads")?;
            let name = if revision.is_none() {
                super::names::for_create(&dir, &name, ".load.json", unique_name.unwrap_or(false))?
            } else {
                name
            };
            let file = def_path(&dir, &name)?;
            if let Some(want) = &revision
                && snapshot(&file)?["revision"] != *want
            {
                return Err(crate::ui_text::MessageKey::NATIVE_API_COLLECTION_FILE_CONFLICT.into());
            }
            files::write_json(&file, &document, revision.is_some())?;
            let mut saved = snapshot(&file)?;
            saved["name"] = json!(name);
            Ok(saved)
        }
        Query::History { name } => {
            let home = scope(state, root)?;
            let mut entries = Vec::new();
            for id in read_list(&home, ".summary.json")? {
                let summary = files::read_json(&home.join(format!("{id}.summary.json")))?;
                if summary["name"] == name {
                    entries.push(summary);
                }
            }
            entries.sort_by_key(|s| std::cmp::Reverse(s["started"].as_u64().unwrap_or_default()));
            Ok(
                json!({"items":entries,"baseline":baselines(&home.join("baseline.json"))?["runs"][&name]}),
            )
        }
        Query::Result { id } => {
            let home = scope(state, root)?;
            let id = uuid(&id)?;
            let summary = files::read_json(&home.join(format!("{id}.summary.json")))?;
            let file = fs::File::open(home.join(format!("{id}.ndjson.gz"))).map_err(disk)?;
            let mut data = String::new();
            GzDecoder::new(file)
                .take(MAX_RECORD as u64 + 1)
                .read_to_string(&mut data)
                .map_err(disk)?;
            if data.len() > MAX_RECORD {
                return Err(INVALID.into());
            }
            let events = data
                .lines()
                .map(serde_json::from_str)
                .collect::<std::result::Result<Vec<Value>, _>>()
                .map_err(|_| INVALID)?;
            Ok(json!({"summary":summary,"events":events}))
        }
        Query::Baseline { name, id } => {
            files::validate_name(&name)?;
            let home = scope(state, root)?;
            let file = home.join("baseline.json");
            let mut doc = baselines(&file)?;
            if let Some(id) = id {
                let id = uuid(&id)?;
                let item = files::read_json(&home.join(format!("{id}.summary.json")))?;
                if item["name"] != name {
                    return Err(INVALID.into());
                }
                doc["runs"][&name] = json!(id);
            } else if let Some(map) = doc["runs"].as_object_mut() {
                map.remove(&name);
            }
            files::write_json(&file, &doc, true)?;
            Ok(Value::Null)
        }
    }
}
pub(super) struct Recorder {
    out: Option<GzEncoder<NamedTempFile>>,
    home: PathBuf,
    summary: Value,
    written: usize,
}
impl Recorder {
    pub(super) fn new(
        app: &AppHandle,
        root: &str,
        name: &str,
        spec: &impl Serialize,
        id: &str,
    ) -> Result<Self> {
        let home = scope(&app.state::<AppState>(), root)?;
        let id = uuid(id)?;
        files::validate_name(name)?;
        let mut spec = serde_json::to_value(spec).map_err(|_| INVALID)?;
        if let Some(map) = spec.as_object_mut() {
            map.remove("rows");
        }
        let started = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let out = GzEncoder::new(
            NamedTempFile::new_in(&home).map_err(disk)?,
            Compression::fast(),
        );
        Ok(Self {
            out: Some(out),
            home,
            summary: json!({"format":1,"id":id,"name":name,"spec":spec,"started":started,"version":env!("CARGO_PKG_VERSION"),"scope":"inProcessMock"}),
            written: 0,
        })
    }
    pub(super) fn observe(&mut self, event: &impl Serialize) -> Result<()> {
        let event = serde_json::to_value(event).map_err(|_| INVALID)?;
        let mut point = event.clone();
        if let Some(map) = point.as_object_mut() {
            map.remove("total");
            map.remove("requests");
            map.remove("errorSamples");
        }
        let bytes = serde_json::to_vec(&point).map_err(|_| INVALID)?;
        if self.written + bytes.len() < MAX_RECORD {
            let out = self.out.as_mut().ok_or(INVALID)?;
            out.write_all(&bytes)
                .and_then(|_| out.write_all(b"\n"))
                .map_err(disk)?;
            self.written += bytes.len() + 1;
        } else {
            self.summary["timelineTruncated"] = json!(true);
        }
        if matches!(
            event["phase"].as_str(),
            Some("finished" | "failed" | "stopped")
        ) {
            let id = self.summary["id"].as_str().ok_or(INVALID)?.to_owned();
            let file = self.out.take().ok_or(INVALID)?.finish().map_err(disk)?;
            file.as_file().sync_all().map_err(disk)?;
            file.persist_noclobber(self.home.join(format!("{id}.ndjson.gz")))
                .map_err(|e| disk(e.error))?;
            self.summary["final"] = event;
            // Summary is the commit marker. Readers cannot observe an unfinished timeline.
            files::write_json(
                &self.home.join(format!("{id}.summary.json")),
                &self.summary,
                false,
            )?;
        }
        Ok(())
    }
}
#[tauri::command]
pub async fn api_load_export(app: AppHandle, format: String, text: String) -> Result<bool> {
    if !matches!(format.as_str(), "csv" | "html" | "json") || text.len() > MAX_RECORD * 2 {
        return Err(INVALID.into());
    }
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_file_name(format!("load-report.{format}"))
        .add_filter(format.to_ascii_uppercase(), &[&format])
        .save_file()
        .await
    else {
        return Ok(false);
    };
    crate::blocking::blocking(app, move |_| {
        crate::maintenance::atomic_write(file.path(), text.as_bytes())?;
        Ok(true)
    })
    .await
}

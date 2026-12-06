//! Error examples contain dimensions only. Raw samples are opt-in and never reach the webview.
use super::{Result, metrics::Sample};
use crate::{
    AppState,
    api::{commands::with_collection_state, files, load_records},
    failure::disk,
};
use serde::Serialize;
use std::{
    collections::{BTreeMap, VecDeque},
    fs,
    io::{BufWriter, Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::AppHandle;
use tempfile::NamedTempFile;
const MAX_BYTES: u64 = 64 * 1024 * 1024;
const INTERVAL_ROWS: usize = 20000;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Example {
    at: u64,
    request: String,
    status: u16,
    elapsed_ms: f64,
    raw_ms: f64,
    bytes: usize,
    error: Option<&'static str>,
}
#[derive(Default, Clone, Serialize)]
pub(super) struct Examples {
    first: Vec<Example>,
    recent: VecDeque<Example>,
}
pub(super) type Errors = BTreeMap<&'static str, Examples>;
#[derive(Clone)]
pub(super) struct Raw {
    at: u64,
    index: usize,
    status: u16,
    elapsed: u64,
    raw: u64,
    bytes: usize,
    sent: usize,
    error: Option<&'static str>,
}
#[derive(Default)]
pub(super) struct Samples {
    pub errors: Errors,
    pub batch: Vec<Raw>,
    pub dropped: u64,
}
impl Samples {
    pub fn add(&mut self, s: &Sample, path: &str, raw: bool) {
        if !raw && s.error.is_none() {
            return;
        }
        let at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        if let Some(kind) = s.error {
            let e = Example {
                at,
                request: path.to_owned(),
                status: s.status,
                elapsed_ms: s.corrected_us as f64 / 1000.,
                raw_ms: s.raw_us as f64 / 1000.,
                bytes: s.received,
                error: s.error,
            };
            let items = self.errors.entry(kind).or_default();
            if items.first.len() < 20 {
                items.first.push(e.clone());
            }
            if items.recent.len() == 20 {
                items.recent.pop_front();
            }
            items.recent.push_back(e);
        }
        if raw {
            if self.batch.len() >= INTERVAL_ROWS {
                self.dropped += 1;
                return;
            }
            self.batch.push(Raw {
                at,
                index: s.index,
                status: s.status,
                elapsed: s.corrected_us,
                raw: s.raw_us,
                bytes: s.received,
                sent: s.sent,
                error: s.error,
            });
        }
    }
}
#[derive(Default, Clone, Serialize)]
pub(super) struct Summary {
    pub enabled: bool,
    pub written: u64,
    pub dropped: u64,
}
pub(super) struct Writer {
    file: Option<BufWriter<NamedTempFile>>,
    dest: PathBuf,
    paths: Vec<String>,
    bytes: u64,
    rows: u64,
    dropped: u64,
}
impl Writer {
    pub fn start(state: &AppState, root: &str, id: &str, paths: &[String]) -> Result<Self> {
        Self::open(load_records::raw_file(state, root, id)?, paths)
    }
    fn open(dest: PathBuf, paths: &[String]) -> Result<Self> {
        let mut file = BufWriter::new(
            NamedTempFile::new_in(dest.parent().ok_or(files::INVALID_TARGET)?).map_err(disk)?,
        );
        let header =
            b"time_ms,request,status,corrected_ms,raw_ms,received_bytes,sent_bytes,error\r\n";
        file.write_all(header).map_err(disk)?;
        let paths = paths
            .iter()
            .map(|p| {
                let mut cell = p.replace('"', "\"\"");
                if cell.trim_start().starts_with(['=', '+', '-', '@']) {
                    cell.insert(0, '\'');
                }
                format!("\"{cell}\"")
            })
            .collect();
        Ok(Self {
            file: Some(file),
            dest,
            paths,
            bytes: header.len() as u64,
            rows: 0,
            dropped: 0,
        })
    }
    pub fn write(&mut self, batch: &[Raw], summary: &mut Summary, done: bool) -> Result<()> {
        let file = self.file.as_mut().ok_or(files::INVALID_TARGET)?;
        for (i, s) in batch.iter().enumerate() {
            let line = format!(
                "{},{},{},{:.3},{:.3},{},{},{}\r\n",
                s.at,
                self.paths[s.index],
                s.status,
                s.elapsed as f64 / 1000.,
                s.raw as f64 / 1000.,
                s.bytes,
                s.sent,
                s.error.unwrap_or("")
            );
            if self.bytes + line.len() as u64 > MAX_BYTES {
                self.dropped += (batch.len() - i) as u64;
                break;
            }
            file.write_all(line.as_bytes()).map_err(disk)?;
            self.rows += 1;
            self.bytes += line.len() as u64;
        }
        summary.written = self.rows;
        summary.dropped += self.dropped;
        if done {
            let file = self
                .file
                .take()
                .ok_or(files::INVALID_TARGET)?
                .into_inner()
                .map_err(|e| disk(e.into_error()))?;
            file.as_file().sync_all().map_err(disk)?;
            file.persist_noclobber(&self.dest)
                .map_err(|e| disk(e.error))?;
        }
        Ok(())
    }
}
fn read(file: &Path) -> Result<Vec<u8>> {
    let meta = fs::symlink_metadata(file).map_err(disk)?;
    if !meta.is_file() || files::is_link(&meta) || meta.len() > MAX_BYTES {
        return Err(files::INVALID_TARGET.into());
    }
    let mut data = Vec::new();
    fs::File::open(file)
        .map_err(disk)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut data)
        .map_err(disk)?;
    if data.len() as u64 > MAX_BYTES {
        return Err(files::INVALID_TARGET.into());
    }
    Ok(data)
}
#[tauri::command]
pub async fn api_load_samples_export(app: AppHandle, root: String, id: String) -> Result<bool> {
    let file = with_collection_state(app.clone(), move |state| {
        load_records::raw_file(state, &root, &id)
    })
    .await?;
    let Some(dest) = rfd::AsyncFileDialog::new()
        .set_file_name("load-samples.csv")
        .add_filter("CSV", &["csv"])
        .save_file()
        .await
    else {
        return Ok(false);
    };
    crate::blocking::blocking(app, move |_| {
        crate::maintenance::atomic_write(dest.path(), &read(&file)?)?;
        Ok(true)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn examples_bound_both_ends_and_csv_is_published_after_final_sample() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("run.csv");
        let paths = vec!["=formula,example.req.json".into()];
        let mut writer = Writer::open(file.clone(), &paths).unwrap();
        let mut samples = Samples::default();
        for i in 0..73 {
            samples.add(
                &Sample {
                    index: 0,
                    status: 400,
                    error: Some("http"),
                    sent: 3,
                    received: i,
                    raw_us: 11,
                    corrected_us: 22,
                },
                &paths[0],
                true,
            );
        }
        let errors = &samples.errors["http"];
        assert_eq!(errors.first.len(), 20);
        assert_eq!(errors.first[19].bytes, 19);
        assert_eq!(errors.recent[0].bytes, 53);
        let mut summary = Summary::default();
        writer
            .write(&samples.batch[..70], &mut summary, false)
            .unwrap();
        assert_eq!(summary.written, 70);
        assert!(!file.exists());
        writer
            .write(&samples.batch[70..], &mut summary, true)
            .unwrap();
        let text = String::from_utf8(read(&file).unwrap()).unwrap();
        assert_eq!(text.lines().count(), 74);
        assert!(text.contains("\"'=formula,example.req.json\""));
        assert_eq!(summary.written, 73);
    }
}

use crate::{failure::disk, storage::Result, ui_text::MessageKey as Msg};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::ErrorKind,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const LIMIT: usize = 500;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    path: String,
    method: String,
    url: String,
    status: u16,
    elapsed_ms: f64,
    timestamp: u64,
}

impl Entry {
    pub(super) fn new(
        path: String,
        method: String,
        url: &str,
        status: u16,
        elapsed_ms: f64,
    ) -> Self {
        Self {
            path,
            method,
            url: safe_url(url),
            status,
            elapsed_ms,
            timestamp: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
        }
    }
}

fn safe_url(value: &str) -> String {
    if value == "••••" {
        return value.to_owned();
    }
    let Ok(mut url) = url::Url::parse(value) else {
        return String::new();
    };
    let _ = url.set_username("");
    let _ = url.set_password(None);
    url.set_fragment(None);
    if url.query().is_some() {
        let names: Vec<String> = url.query_pairs().map(|(key, _)| key.into_owned()).collect();
        url.query_pairs_mut()
            .clear()
            .extend_pairs(names.iter().map(|name| (name, "***")));
    }
    url.into()
}

pub(super) fn list(dir: &Path) -> Result<Vec<Entry>> {
    let path = dir.join("history.json");
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(disk(e)),
    };
    serde_json::from_slice(&bytes).map_err(|_| Msg::NATIVE_API_REQUEST_PRIVATE_DATA.into())
}

pub(super) fn append(dir: &Path, entry: Entry) -> Result<()> {
    let mut entries = list(dir)?;
    entries.truncate(LIMIT - 1);
    entries.insert(0, entry);
    let bytes = serde_json::to_vec(&entries).map_err(|_| Msg::NATIVE_API_REQUEST_PRIVATE_DATA)?;
    fs::create_dir_all(dir).map_err(disk)?;
    crate::maintenance::atomic_write(&dir.join("history.json"), &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_recent_summaries_and_never_records_query_values() {
        let dir = tempfile::tempdir().unwrap();
        let entry = || {
            Entry::new(
                "test.req.json".into(),
                "GET".into(),
                "https://person:secret@example.org/p?code=private&code=again#private",
                200,
                1.0,
            )
        };
        let seeded: Vec<_> = (0..LIMIT).map(|_| entry()).collect();
        fs::write(
            dir.path().join("history.json"),
            serde_json::to_vec(&seeded).unwrap(),
        )
        .unwrap();
        append(dir.path(), entry()).unwrap();
        let rows = list(dir.path()).unwrap();
        assert_eq!(rows.len(), LIMIT);
        assert_eq!(rows[0].url, "https://example.org/p?code=***&code=***");
    }
}

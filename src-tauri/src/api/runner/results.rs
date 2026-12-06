use super::*;
use crate::{blocking::blocking, failure::disk, maintenance::atomic_write};
use std::{
    fs,
    io::{ErrorKind, Read},
    path::Path,
};
pub(super) const MAX_RESULT: usize = 32 * 1024 * 1024;
#[derive(Serialize)]
pub struct Summary {
    pub id: String,
    pub timestamp: u64,
}
fn list(dir: &Path) -> Result<Vec<(Summary, PathBuf)>> {
    let reader = match fs::read_dir(dir) {
        Ok(v) => v,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(disk(e)),
    };
    let mut out = vec![];
    for file in reader {
        let file = file.map_err(disk)?;
        let name = file.file_name();
        let Some((time, id)) = name
            .to_str()
            .and_then(|s| s.strip_suffix(".json"))
            .and_then(|s| s.split_once('_'))
        else {
            continue;
        };
        let Ok(timestamp) = time.parse::<u64>() else {
            continue;
        };
        if Uuid::parse_str(id).is_err() {
            continue;
        }
        out.push((
            Summary {
                id: id.into(),
                timestamp,
            },
            file.path(),
        ));
    }
    out.sort_by(|(a, _), (b, _)| b.timestamp.cmp(&a.timestamp).then_with(|| b.id.cmp(&a.id)));
    Ok(out)
}
pub(super) fn save(dir: &Path, run: &Record) -> Result<()> {
    let bytes = serde_json::to_vec(run).map_err(|_| INVALID)?;
    if bytes.len() > MAX_RESULT {
        return Err(INVALID.into());
    }
    fs::create_dir_all(dir).map_err(disk)?;
    atomic_write(
        &dir.join(format!("{}_{}.json", run.timestamp, run.id)),
        &bytes,
    )?;
    for (_, old) in list(dir)?.into_iter().skip(50) {
        fs::remove_file(old).map_err(disk)?;
    }
    Ok(())
}
fn read(dir: &Path, id: &str) -> Result<Record> {
    let path = list(dir)?
        .into_iter()
        .find(|(s, _)| s.id == id)
        .ok_or(INVALID)?
        .1;
    let meta = fs::symlink_metadata(&path).map_err(disk)?;
    if !meta.is_file() || files::is_link(&meta) || meta.len() > MAX_RESULT as u64 {
        return Err(INVALID.into());
    }
    let mut bytes = vec![];
    fs::File::open(path)
        .map_err(disk)?
        .take(MAX_RESULT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(disk)?;
    if bytes.len() > MAX_RESULT {
        return Err(INVALID.into());
    }
    serde_json::from_slice(&bytes).map_err(|_| Msg::NATIVE_API_REQUEST_PRIVATE_DATA.into())
}
async fn directory(app: &AppHandle, root: String) -> Result<PathBuf> {
    with_collection_state(app.clone(), move |s| {
        Ok(s.directory
            .join("api")
            .join(collection::identity(&registered(&s.store, &root)?)?.0)
            .join("runs"))
    })
    .await
}
#[tauri::command]
pub async fn api_runner_results(app: AppHandle, root: String) -> Result<Vec<Summary>> {
    let dir = directory(&app, root).await?;
    app.state::<AppState>()
        .api_runtime
        .history(move || Ok(list(&dir)?.into_iter().map(|(s, _)| s).collect()))
        .await
}
#[tauri::command]
pub async fn api_runner_result(app: AppHandle, root: String, id: String) -> Result<Record> {
    let dir = directory(&app, root).await?;
    app.state::<AppState>()
        .api_runtime
        .history(move || read(&dir, &id))
        .await
}
fn escape(value: &str) -> String {
    value
        .chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\r' | '\t'))
        .collect::<String>()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}
fn rendered(result: &Record, format: &str) -> Result<String> {
    use std::fmt::Write;
    if format == "json" {
        return serde_json::to_string_pretty(result).map_err(|_| INVALID.into());
    }
    let mut out = String::new();
    let failures = result.cells.iter().filter(|c| !c.passed).count();
    match format {
        "junit" => {
            write!(out, r#"<?xml version="1.0" encoding="UTF-8"?><testsuite name="DachsTerm" tests="{}" failures="{}">"#, result.cells.len(), failures).unwrap();
        }
        "html" => {
            out.push_str(r#"<!doctype html><html><meta charset="utf-8"><title>DachsTerm</title><h1>DachsTerm</h1><p>"#);
            write!(
                out,
                "{} / {} ✓</p>",
                result.cells.len() - failures,
                result.cells.len()
            )
            .unwrap();
            out.push_str("<table><thead><tr><th>#</th><th>Request</th><th>Status</th><th>ms</th><th>Checks</th></tr></thead><tbody>");
        }
        _ => return Err(INVALID.into()),
    }
    for c in &result.cells {
        let name = escape(result.requests.get(c.step).ok_or(INVALID)?);
        let rules = c
            .checks
            .iter()
            .map(|r| format!("{} {}", if r.passed { "✓" } else { "✗" }, escape(&r.label)))
            .collect::<Vec<_>>()
            .join(", ");
        if format == "junit" {
            write!(
                out,
                "<testcase classname=\"iteration-{}\" name=\"{}\" time=\"{:.6}\">",
                c.iteration + 1,
                name,
                c.elapsed_ms / 1000.
            )
            .unwrap();
            if !c.passed {
                write!(out, "<failure>{rules}</failure>").unwrap();
            }
            out.push_str("</testcase>");
        } else {
            write!(
                out,
                "<tr><td>{}</td><td>{name}</td><td>{} {}</td><td>{:.1}</td><td>{rules}</td></tr>",
                c.iteration + 1,
                if c.passed { "✓" } else { "✗" },
                c.status.map_or(String::new(), |n| n.to_string()),
                c.elapsed_ms
            )
            .unwrap();
        }
    }
    out.push_str(if format == "junit" {
        "</testsuite>"
    } else {
        "</tbody></table></html>"
    });
    Ok(out)
}
#[tauri::command]
pub async fn api_runner_export(
    app: AppHandle,
    root: String,
    id: String,
    format: String,
) -> Result<bool> {
    let ext = match format.as_str() {
        "junit" => "xml",
        "html" => "html",
        "json" => "json",
        _ => return Err(INVALID.into()),
    };
    let record = api_runner_result(app.clone(), root, id).await?;
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title(Msg::NATIVE_API_RUNNER_EXPORT.text())
        .set_file_name(format!("run-{}.{}", record.timestamp, ext))
        .add_filter(ext, [ext].as_slice())
        .save_file()
        .await
    else {
        return Ok(false);
    };
    let path = file.path().to_owned();
    blocking(app, move |_| {
        atomic_write(&path, rendered(&record, &format)?.as_bytes())?;
        Ok(true)
    })
    .await
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retains_fifty_records_and_escapes_exported_names() {
        let temp = tempfile::tempdir().unwrap();
        let mut cell = Cell::empty(0, 0);
        cell.passed = true;
        let mut run = Record {
            id: String::new(),
            timestamp: 0,
            environment: String::new(),
            requests: vec!["<item>&.req.json".into()],
            iterations: 1,
            cancelled: false,
            cells: vec![cell],
        };
        for i in 1..=52 {
            run.id = Uuid::new_v4().to_string();
            run.timestamp = i;
            save(temp.path(), &run).unwrap();
        }
        let index = list(temp.path()).unwrap();
        assert_eq!(index.len(), 50);
        assert_eq!(index[49].0.timestamp, 3);
        let saved = read(temp.path(), &run.id).unwrap();
        assert!(
            rendered(&saved, "junit")
                .unwrap()
                .contains("&lt;item&gt;&amp;")
        );
        assert!(
            rendered(&saved, "html")
                .unwrap()
                .contains("&lt;item&gt;&amp;")
        );
    }
}

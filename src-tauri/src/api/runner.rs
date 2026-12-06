//! Sequential collection runs. Every network step uses the same HTTP or TCP engine as its
//! request tab. Dropping a step on cancellation drops its socket and releases its run guard.
pub(crate) mod data;
pub(crate) mod results;
use super::{
    checks, collection, commands::with_collection_state, env, execution, files, http::RequestInput,
    registered, tcp,
};
use crate::{AppState, net_tools::SourceArg, storage::Result, ui_text::MessageKey as Msg};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::PathBuf,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, ipc::Channel};
use uuid::Uuid;

type Row = BTreeMap<String, String>;
const INVALID: Msg = Msg::NATIVE_API_RUNNER_INVALID;
const MAX_CELLS: usize = 20_000;

#[derive(Deserialize)]
pub struct Step {
    path: String,
    request: Value,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    environment: String,
    source: SourceArg,
    repeats: usize,
    delay_ms: u64,
    failure: Failure,
    keep_cookies: bool,
    production_confirmed: bool,
    #[serde(default)]
    rows: Vec<Row>,
}
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Failure {
    Continue,
    StopIteration,
    Stop,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Verdict {
    label: String,
    passed: bool,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cell {
    iteration: usize,
    step: usize,
    passed: bool,
    elapsed_ms: f64,
    status: Option<u16>,
    size: u64,
    checks: Vec<Verdict>,
    extraction_errors: usize,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    id: String,
    timestamp: u64,
    environment: String,
    requests: Vec<String>,
    iterations: usize,
    cancelled: bool,
    cells: Vec<Cell>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detail {
    method: String,
    url: String,
    sent: String,
    received: String,
}
#[derive(Serialize)]
pub struct Event {
    cell: Cell,
    detail: Option<Detail>,
    error: Option<String>,
}

fn validate(steps: &[Step], o: &Options) -> Result<usize> {
    let count = o.repeats.checked_mul(o.rows.len().max(1)).ok_or(INVALID)?;
    if steps.is_empty()
        || count == 0
        || steps.len().checked_mul(count).is_none_or(|n| n > MAX_CELLS)
        || o.delay_ms > 600_000
        || o.rows.iter().any(|r| r.len() > 256)
    {
        return Err(INVALID.into());
    }
    let mut row_bytes = 0usize;
    for (key, value) in o.rows.iter().flat_map(|r| r.iter()) {
        env::valid_key(key)?;
        row_bytes = row_bytes
            .saturating_add(key.len())
            .saturating_add(value.len());
    }
    if row_bytes > data::LIMIT {
        return Err(INVALID.into());
    }
    // Reject an oversized result before sending the first request. File paths appear only
    // once, while every iteration serializes its own cell and assertion labels.
    let mut stored = 1024usize.saturating_add(o.environment.len().saturating_mul(6));
    for step in steps {
        let mut cell = 256usize;
        if let Some(checks) = step.request["checks"].as_array() {
            if checks.len() > 256 {
                return Err(INVALID.into());
            }
            for rule in checks {
                let label = rule["label"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| rule["target"].as_str())
                    .unwrap_or("");
                let encoded = serde_json::to_vec(&short(label, 256)).map_err(|_| INVALID)?;
                cell += 40 + encoded.len();
            }
        }
        stored = stored
            .saturating_add(step.path.len().saturating_mul(6) + 4)
            .saturating_add(cell.saturating_mul(count));
    }
    if stored > results::MAX_RESULT {
        return Err(INVALID.into());
    }
    Ok(count)
}
fn short(text: &str, limit: usize) -> String {
    text.chars().take(limit).collect()
}
impl Cell {
    fn empty(iteration: usize, step: usize) -> Self {
        Self {
            iteration,
            step,
            passed: false,
            elapsed_ms: 0.,
            status: None,
            size: 0,
            checks: vec![],
            extraction_errors: 0,
        }
    }
    fn tested(&mut self, rules: Vec<checks::Verdict>) {
        self.checks = rules
            .into_iter()
            .map(|r| Verdict {
                label: short(&r.label, 256),
                passed: r.passed,
            })
            .collect();
        self.passed = self.extraction_errors == 0
            && self.checks.iter().all(|r| r.passed)
            && (!self.checks.is_empty() || self.status.is_none_or(|s| s < 400));
    }
}
struct Job<'a> {
    app: &'a AppHandle,
    root: &'a str,
    options: &'a Options,
}
impl Job<'_> {
    async fn exchange(&self, step: &Step, row: &Row, cell: &mut Cell) -> Result<Option<Detail>> {
        let o = self.options;
        if step.request["tcp"].is_object() {
            let result: tcp::RunResponse = tcp::run_request(
                self.app,
                self.root,
                &step.path,
                &o.environment,
                &step.request,
                o.source.clone(),
                row,
            )
            .await?;
            cell.elapsed_ms = result.elapsed_ms;
            cell.size = result.size;
            cell.tested(result.checks);
            return Ok(Some(Detail {
                method: "TCP".into(),
                url: String::new(),
                sent: result.sent_preview,
                received: result.received_preview,
            }));
        }
        let mut input: RequestInput =
            serde_json::from_value(step.request.clone()).map_err(|_| INVALID)?;
        input.runner_row = Some(row.clone());
        input.settings.cookies &= o.keep_cookies;
        input.refresh_oauth = false;
        input.save_oauth_as = None;
        let msg = execution::api_send(
            self.app.clone(),
            self.root.into(),
            step.path.clone(),
            Uuid::new_v4().to_string(),
            input,
            String::new(),
            false,
            Some(o.environment.clone()),
            Some(o.source.clone()),
            None,
        )
        .await?;
        let Some(execution::SendResult::Exchange(outcome)) = msg else {
            return Err(INVALID.into());
        };
        let response = outcome.response;
        cell.elapsed_ms = response.elapsed_ms;
        cell.size = response.size;
        cell.status = Some(response.status);
        cell.extraction_errors = outcome.extraction_errors.len();
        cell.tested(outcome.checks);
        let received = if outcome.sensitive {
            "••••".into()
        } else {
            let len = response.body_base64.len().min(2048);
            STANDARD
                .decode(&response.body_base64[..len])
                .ok()
                .map(|v| String::from_utf8_lossy(&v).into_owned())
                .unwrap_or_default()
        };
        Ok(Some(Detail {
            method: short(&response.sent.method, 64),
            url: short(&response.sent.url, 1024),
            sent: if outcome.sensitive {
                "••••".into()
            } else {
                short(&response.sent.body, 1024)
            },
            received,
        }))
    }
}
#[tauri::command]
pub async fn api_runner_start(
    app: AppHandle,
    root: String,
    id: String,
    steps: Vec<Step>,
    options: Options,
    events: Channel<Event>,
) -> Result<Record> {
    if Uuid::parse_str(&id).is_err() {
        return Err(INVALID.into());
    }
    let count = validate(&steps, &options)?;
    let state = app.state::<AppState>();
    let mut run = state.api_runtime.start(id.clone())?;
    let private = {
        let root = root.clone();
        let name = options.environment.clone();
        let approved = options.production_confirmed;
        let paths = steps.iter().map(|s| s.path.clone()).collect::<Vec<_>>();
        with_collection_state(app.clone(), move |s| {
            let dir = registered(&s.store, &root)?;
            if env::production(&dir, &s.directory, &name)? && !approved {
                return Err(Msg::NATIVE_API_RUNNER_PRODUCTION.into());
            }
            for p in paths {
                if !p.ends_with(".req.json") {
                    return Err(INVALID.into());
                }
                files::resolve(&dir, &p)?;
            }
            Ok(s.directory
                .join("api")
                .join(collection::identity(&dir)?.0)
                .join("runs"))
        })
        .await?
    };
    let mut record = Record {
        id,
        timestamp: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
        environment: options.environment.clone(),
        requests: steps.iter().map(|s| s.path.clone()).collect(),
        iterations: count,
        cancelled: false,
        cells: vec![],
    };
    let job = Job {
        app: &app,
        root: &root,
        options: &options,
    };
    let empty = Row::new();
    'run: for iteration in 0..count {
        let row = if options.rows.is_empty() {
            &empty
        } else {
            &options.rows[iteration % options.rows.len()]
        };
        for (i, step) in steps.iter().enumerate() {
            let mut cell = Cell::empty(iteration, i);
            let future = async {
                if !record.cells.is_empty() && options.delay_ms > 0 {
                    tokio::time::sleep(Duration::from_millis(options.delay_ms)).await;
                }
                let started = Instant::now();
                let response = job.exchange(step, row, &mut cell).await;
                if response.is_err() {
                    cell.elapsed_ms = started.elapsed().as_secs_f64() * 1000.;
                }
                response
            };
            let result = tokio::select! {
                biased;
                _ = &mut run.stopped => {
                    record.cancelled = true;
                    break 'run;
                },
                response = future => response,
            };
            let (detail, error) = match result {
                Ok(d) => (d, None),
                Err(e) => (None, Some(e)),
            };
            let failed = !cell.passed;
            let alive = events
                .send(Event {
                    cell: cell.clone(),
                    detail,
                    error,
                })
                .is_ok();
            record.cells.push(cell);
            if !alive {
                record.cancelled = true;
                break 'run;
            }
            if failed {
                match options.failure {
                    Failure::Continue => (),
                    Failure::StopIteration => break,
                    Failure::Stop => break 'run,
                }
            }
        }
    }
    app.state::<AppState>()
        .api_runtime
        .history(move || {
            results::save(&private, &record)?;
            Ok(record)
        })
        .await
}

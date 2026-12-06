//! Load measurements use an active, application-owned mock service in process.
mod criteria;
mod metrics;
mod model;
mod observers;
pub(crate) mod samples;
mod schedule;
#[cfg(test)]
mod tests;
mod work;
use super::{commands::with_collection_state, load_records::Recorder, registered};
use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
use model::Spec;
use schedule::{Control, Event};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager, State, ipc::Channel};
use tokio::sync::mpsc;
const INVALID: Msg = Msg::NATIVE_API_LOAD_CONFIG;
pub(super) fn definition(document: &serde_json::Value) -> Result<serde_json::Value> {
    if document.get("rows").is_some() || super::request::contains_secret(document) {
        return Err(INVALID.into());
    }
    let spec: Spec = serde_json::from_value(document.clone()).map_err(|_| INVALID)?;
    // Empty scenarios and an unselected mock are valid while authoring a definition.
    let mut value = document.clone();
    super::files::fill_defaults(&mut value, serde_json::to_value(spec).map_err(|_| INVALID)?);
    Ok(value)
}
#[derive(Default)]
pub(super) struct Runs(Mutex<Registry>);
#[derive(Default)]
struct Registry {
    closed: bool,
    active: HashMap<String, mpsc::Sender<Control>>,
}
impl Runs {
    pub fn shutdown(&self) {
        let mut registry = self.0.lock().unwrap();
        registry.closed = true;
        registry.active.clear();
    }
}
#[tauri::command]
pub async fn api_load_start(
    app: AppHandle,
    root: String,
    name: String,
    mut spec: Spec,
    on_event: Channel<Event>,
) -> Result<String> {
    spec.validate()?;
    let id = uuid::Uuid::new_v4().to_string();
    let run = id.clone();
    let handle = app.clone();
    let (work, closed, recorder, mut raw) = with_collection_state(app.clone(), move |state| {
        let dir = registered(&state.store, &root)?;
        let target = state.api_runtime.mocks.benchmark(&root, &spec.mock)?;
        if spec.criteria.iter().any(|r| r.metric == "baselineP95") {
            let summary = super::load_records::baseline(state, &root, &name)?;
            spec.reference_run = summary["id"].as_str().map(str::to_owned);
            for rule in spec.criteria.iter().filter(|r| r.metric == "baselineP95") {
                let m = if rule.path.is_empty() {
                    &summary["final"]["total"]
                } else {
                    &summary["final"]["requests"][&rule.path]
                };
                let p95 = m["p95"]
                    .as_f64()
                    .filter(|n| *n > 0.)
                    .ok_or(Msg::NATIVE_API_LOAD_BASELINE)?;
                spec.reference_p95.insert(rule.path.clone(), p95);
            }
        }
        let work = work::Work::new(state, &dir, target.service, spec)?;
        let recorder = Recorder::new(&handle, &root, &name, &work.spec, &run)?;
        let raw = work
            .spec
            .raw_samples
            .then(|| samples::Writer::start(state, &root, &run, &work.paths))
            .transpose()?;
        Ok((Arc::new(work), target.closed, recorder, raw))
    })
    .await?;
    let (tx, rx) = mpsc::channel(16);
    {
        let state = app.state::<AppState>();
        let mut registry = state.api_runtime.loads.0.lock().unwrap();
        if registry.closed || registry.active.len() >= 2 {
            return Err(Msg::NATIVE_API_LOAD_BUSY.into());
        }
        registry.active.insert(id.clone(), tx);
    }
    let run = id.clone();
    let observers = observers::Observers::start(&app, &work.spec.monitors);
    tauri::async_runtime::spawn(async move {
        let (tx, mut events) = mpsc::channel::<Event>(8);
        let output = tauri::async_runtime::spawn_blocking(move || {
            let mut recorder = Some(recorder);
            let mut raw_failure = None;
            let sampler = crate::resources::Sampler::default();
            while let Some(mut event) = events.blocking_recv() {
                let share = sampler
                    .sample(crate::resources::Open {
                        shells: vec![],
                        connections: vec![],
                    })
                    .parts
                    .app;
                event.observers = observers.snapshot();
                event.generator = schedule::Generator {
                    cpu: share.cpu,
                    memory: share.memory,
                    sockets: 0,
                };
                if let Some(writer) = raw.as_mut()
                    && let Err(message) = writer.write(
                        &event.batch,
                        &mut event.raw_samples,
                        matches!(event.phase, "finished" | "stopped" | "failed"),
                    )
                {
                    raw_failure = Some(message);
                    raw = None;
                }
                if let Some(message) = &raw_failure {
                    event.message = Some(message.clone());
                    event.raw_samples.enabled = false;
                }
                if let Some(writer) = recorder.as_mut()
                    && let Err(message) = writer.observe(&event)
                {
                    event.message = Some(message);
                    recorder = None;
                }
                let _ = on_event.send(event);
            }
        });
        schedule::run(work, run.clone(), rx, closed, tx).await;
        let _ = output.await;
        app.state::<AppState>()
            .api_runtime
            .loads
            .0
            .lock()
            .unwrap()
            .active
            .remove(&run);
    });
    Ok(id)
}
#[tauri::command]
pub fn api_load_control(
    state: State<'_, AppState>,
    id: String,
    action: &str,
    value: Option<u32>,
) -> Result<()> {
    let command = match action {
        "pause" => Control::Pause,
        "resume" => Control::Resume,
        "stop" => Control::Stop,
        "abort" => Control::Abort,
        "target" => Control::Target(value.filter(|n| *n <= 20000).ok_or(INVALID)?),
        _ => return Err(INVALID.into()),
    };
    let registry = state.api_runtime.loads.0.lock().unwrap();
    registry
        .active
        .get(&id)
        .ok_or(INVALID)?
        .try_send(command)
        .map_err(|_| INVALID.into())
}

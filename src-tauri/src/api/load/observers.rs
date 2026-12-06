use super::model::Monitor;
use crate::{
    AppState,
    kube::{
        Slots,
        snapshot::observation::{ObservedPod, observe_pods},
    },
    monitoring, net_tools,
    ui_text::MessageKey as Msg,
};
use serde::Serialize;
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tokio::task::JoinSet;

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Observation {
    profile_id: String,
    name: String,
    namespace: Option<String>,
    #[serde(flatten)]
    host: Option<monitoring::Sample>,
    pods: Vec<ObservedPod>,
    pod_count: usize,
    error: Option<String>,
    pod_error: Option<String>,
}
pub(super) struct Observers {
    samples: Arc<Mutex<Vec<Observation>>>,
    // Dropping the run aborts all outstanding reads, including a blocked kubectl poll.
    _jobs: JoinSet<()>,
}
impl Observers {
    pub(super) fn start(app: &AppHandle, selections: &[Monitor]) -> Self {
        let samples = Arc::new(Mutex::new(
            selections
                .iter()
                .map(|s| Observation {
                    profile_id: s.profile_id.clone(),
                    namespace: s.namespace.clone().filter(|s| !s.is_empty()),
                    ..Default::default()
                })
                .collect::<Vec<_>>(),
        ));
        let mut jobs = JoinSet::new();
        for (i, selection) in selections.iter().cloned().enumerate() {
            jobs.spawn(observe(app.clone(), selection, samples.clone(), i));
        }
        Self {
            samples,
            _jobs: jobs,
        }
    }
    pub(super) fn snapshot(&self) -> Vec<Observation> {
        self.samples.lock().unwrap().clone()
    }
}
async fn observe(
    app: AppHandle,
    selection: Monitor,
    samples: Arc<Mutex<Vec<Observation>>>,
    i: usize,
) {
    let state = app.state::<AppState>();
    let connections = state.connections.clone();
    let store = state.store.clone();
    let lookup = tokio::task::spawn_blocking(move || store.profile(&selection.profile_id));
    let Some(profile) = lookup.await.ok().and_then(Result::ok) else {
        samples.lock().unwrap()[i].error = Some(Msg::NATIVE_SSH_CONNECTION_IS_NOT_READY.into());
        return;
    };
    samples.lock().unwrap()[i].name = profile.name.clone();
    let Some((id, control)) = net_tools::link::reusable(&connections, &profile) else {
        samples.lock().unwrap()[i].error = Some(Msg::NATIVE_SSH_CONNECTION_IS_NOT_READY.into());
        return;
    };
    let mut disconnected = control.stop.subscribe();
    let mut pods = JoinSet::new();
    if let (Some(namespace), Some(mut kube)) =
        (selection.namespace.filter(|s| !s.is_empty()), profile.kube)
    {
        kube.namespace = namespace;
        let slots = app.state::<Slots>().for_connection(&id);
        pods.spawn(sample_pods(
            connections.clone(),
            id.clone(),
            kube,
            slots,
            samples.clone(),
            i,
        ));
    }
    let mut observer = monitoring::Observer::default();
    let mut ticks = ticker();
    loop {
        let sample = tokio::select! {
            biased;
            _ = disconnected.changed() => break,
            value = async {
                ticks.tick().await;
                observer.next(&connections,&id).await
            } => value,
        };
        let mut guard = samples.lock().unwrap();
        let row = &mut guard[i];
        match sample {
            Ok(host) => {
                row.host = Some(host);
                row.error = None;
            }
            Err(e) => {
                row.host = None;
                row.error = Some(e);
            }
        }
    }
    pods.shutdown().await;
    let mut guard = samples.lock().unwrap();
    let row = &mut guard[i];
    row.host = None;
    row.pods.clear();
    row.pod_count = 0;
    row.error = Some(Msg::NATIVE_SSH_CONNECTION_IS_NOT_READY.into());
}
async fn sample_pods(
    connections: Arc<crate::ssh::Connections>,
    id: String,
    kube: crate::kube::KubeSettings,
    slots: Arc<tokio::sync::Semaphore>,
    samples: Arc<Mutex<Vec<Observation>>>,
    i: usize,
) {
    let mut ticks = ticker();
    loop {
        ticks.tick().await;
        let result = observe_pods(&connections, &id, &kube, slots.clone()).await;
        let mut guard = samples.lock().unwrap();
        // One point is serialized every second and held on the dashboard for up to an hour.
        let limit = 256 / guard.len().max(1);
        let sample = &mut guard[i];
        match result {
            Ok(mut values) => {
                sample.pod_count = values.len();
                values.truncate(limit);
                sample.pods = values;
                sample.pod_error = None;
            }
            Err(e) => {
                sample.pods.clear();
                sample.pod_count = 0;
                sample.pod_error = Some(e);
            }
        }
    }
}
fn ticker() -> tokio::time::Interval {
    let mut ticks = tokio::time::interval(Duration::from_secs(1));
    ticks.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    ticks
}

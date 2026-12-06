mod cookies;
use super::http::HttpEngine;
use crate::{storage::Result, ui_text::MessageKey as Msg};
pub(in crate::api) use cookies::CookieSummary;
pub(crate) use cookies::Cookies;
use std::{
    collections::{HashMap, hash_map::Entry},
    path::Path,
    sync::{Arc, Mutex},
};
use tokio::sync::{Semaphore, oneshot};

#[derive(Default)]
struct Runs {
    closing: bool,
    entries: HashMap<String, Option<oneshot::Sender<()>>>,
}

pub(crate) struct Runtime {
    pub(super) variables: Mutex<super::env::RuntimeValues>,
    pub(super) engine: HttpEngine,
    pub(super) tcp: super::tcp::Sessions,
    pub(super) loads: super::load::Runs,
    pub(super) mocks: super::mock::Listeners,
    jars: Mutex<HashMap<String, Cookies>>,
    runs: Mutex<Runs>,
    history: Arc<Semaphore>,
}

impl Default for Runtime {
    fn default() -> Self {
        Self {
            variables: Mutex::default(),
            engine: HttpEngine::default(),
            tcp: Default::default(),
            loads: Default::default(),
            mocks: Default::default(),
            jars: Mutex::default(),
            runs: Mutex::default(),
            history: Arc::new(Semaphore::new(1)),
        }
    }
}

pub(super) struct Run<'a> {
    registry: &'a Runtime,
    id: String,
    pub(super) stopped: oneshot::Receiver<()>,
}

impl Drop for Run<'_> {
    fn drop(&mut self) {
        self.registry.runs.lock().unwrap().entries.remove(&self.id);
    }
}

impl Runtime {
    pub(super) fn start(&self, id: String) -> Result<Run<'_>> {
        if id.is_empty() || id.len() > 128 {
            return Err(Msg::NATIVE_API_REQUEST_RUN_ID.into());
        }
        let mut runs = self.runs.lock().unwrap();
        if runs.closing {
            return Err(Msg::NATIVE_API_REQUEST_CANCELLED.into());
        }
        let Entry::Vacant(entry) = runs.entries.entry(id.clone()) else {
            return Err(Msg::NATIVE_API_REQUEST_RUN_ID.into());
        };
        let (tx, stopped) = oneshot::channel();
        entry.insert(Some(tx));
        Ok(Run {
            registry: self,
            id,
            stopped,
        })
    }

    pub(super) fn cancel(&self, id: &str) {
        // Keep the ID reserved until the original command drops its guard.
        let tx = self
            .runs
            .lock()
            .unwrap()
            .entries
            .get_mut(id)
            .and_then(Option::take);
        if let Some(tx) = tx {
            let _ = tx.send(());
        }
    }

    pub(crate) fn shutdown(&self) {
        let mut runs = self.runs.lock().unwrap();
        runs.closing = true;
        runs.entries.clear();
        drop(runs);
        self.loads.shutdown();
        self.mocks.shutdown();
        self.tcp.shutdown();
        self.engine.close_idle();
    }

    pub(super) fn cookies(&self, dir: &Path, id: &str) -> Cookies {
        self.jars
            .lock()
            .unwrap()
            .entry(id.into())
            .or_insert_with(|| Cookies::new(dir.to_owned(), id.into()))
            .clone()
    }

    pub(super) async fn history<T: Send + 'static>(
        &self,
        work: impl FnOnce() -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let permit = self
            .history
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| Msg::NATIVE_API_REQUEST_PRIVATE_DATA)?;
        tauri::async_runtime::spawn_blocking(move || {
            let _permit = permit;
            work()
        })
        .await
        .map_err(|_| Msg::NATIVE_BLOCKING_THE_WORK_STOPPED_BEFORE_IT.text())?
    }
}

//! Long work a tab starts and can stop: an archive listing, a file search. A tab runs one at a time,
//! so starting again stops what it started before, and a cancel command reaches it by the tab's ID.
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tokio::sync::watch;

/// Whether the user asked the work to stop. Readable from blocking threads and awaitable.
#[derive(Clone)]
pub struct Stop(pub(crate) watch::Receiver<bool>);

impl Stop {
    /// For work nothing can stop.
    pub fn never() -> Self {
        Self(watch::Sender::new(false).subscribe())
    }
    /// A stop and what asks for it, by sending `true`.
    pub fn signal() -> (Arc<watch::Sender<bool>>, Self) {
        let signal = Arc::new(watch::Sender::new(false));
        let stop = Self(signal.subscribe());
        (signal, stop)
    }
    pub(crate) fn asked(&self) -> bool {
        *self.0.borrow()
    }
    pub(crate) async fn wait(&mut self) {
        // Without a sender nobody can ask any more.
        if self.0.wait_for(|asked| *asked).await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

/// Work in progress by tab ID. An entry lasts as long as the `Running` that `begin` returned.
#[derive(Default)]
pub struct Stops(Mutex<HashMap<String, Arc<watch::Sender<bool>>>>);

pub(crate) struct Running<'a> {
    stops: &'a Stops,
    id: String,
    signal: Arc<watch::Sender<bool>>,
}

impl Stops {
    /// Starting again stops what the same tab started before.
    pub(crate) fn begin(&self, id: String) -> (Stop, Running<'_>) {
        let (signal, stop) = Stop::signal();
        if let Some(old) = self.0.lock().unwrap().insert(id.clone(), signal.clone()) {
            old.send_replace(true);
        }
        let running = Running {
            stops: self,
            id,
            signal,
        };
        (stop, running)
    }
    /// Stops the work a tab started. Work that has already ended is left alone.
    pub(crate) fn cancel(&self, id: &str) {
        if let Some(signal) = self.0.lock().unwrap().get(id) {
            signal.send_replace(true);
        }
    }
    /// Stops everything, as the app quits.
    pub(crate) fn cancel_all(&self) {
        for signal in self.0.lock().unwrap().values() {
            signal.send_replace(true);
        }
    }
}

impl Drop for Running<'_> {
    fn drop(&mut self) {
        let mut stops = self.stops.0.lock().unwrap();
        if stops
            .get(&self.id)
            .is_some_and(|current| Arc::ptr_eq(current, &self.signal))
        {
            stops.remove(&self.id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn starting_again_stops_the_work_before_it() {
        let stops = Stops::default();
        let (first, first_run) = stops.begin("tab".into());
        assert!(!first.asked());
        let (second, second_run) = stops.begin("tab".into());
        assert!(first.asked());
        assert!(!second.asked());
        // The older work ending must not take the newer one's entry with it.
        drop(first_run);
        stops.cancel("tab");
        assert!(second.asked());
        drop(second_run);
        assert!(stops.0.lock().unwrap().is_empty());
        stops.cancel("tab");
        assert!(!Stop::never().asked());
    }

    #[test]
    fn quitting_stops_every_tab() {
        let stops = Stops::default();
        let (one, _one) = stops.begin("a".into());
        let (two, _two) = stops.begin("b".into());
        stops.cancel_all();
        assert!(one.asked() && two.asked());
    }

    #[tokio::test]
    async fn waiting_ends_when_asked() {
        let (signal, mut stop) = Stop::signal();
        signal.send_replace(true);
        tokio::time::timeout(std::time::Duration::from_secs(1), stop.wait())
            .await
            .unwrap();
    }
}

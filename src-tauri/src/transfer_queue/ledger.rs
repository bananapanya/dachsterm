//! The queue's records in SQLite, written before a change counts.
//!
//! `transfer_list` reads `state` on the main thread every moment, so nothing writes to the disk
//! while holding it. `writing` is held instead, from reading a record until its new form is in both
//! places. It is always taken before `state`.
use super::*;

impl Transfers {
    pub(super) fn persist(&self, r: &Record) -> Result<()> {
        let value = serde_json::to_string(r).map_err(failure::disk)?;
        if value.len() > MAX_RECORD {
            return Err(Msg::NATIVE_TRANSFER_QUEUE_TRANSFER_LOG_HAS_EXCEEDED_THE.into());
        }
        if let Some(store) = self.store.lock().unwrap().as_ref() {
            let key = format!("queue:{}", r.root.view.id);
            if store.queue_bytes_except(&key)? + value.len() > MAX_TOTAL_RECORD {
                return Err(Msg::NATIVE_TRANSFER_QUEUE_TRANSFER_QUEUE_LOG_IS_CAPPED.into());
            }
            store.set_setting(&key, &value)?;
        }
        Ok(())
    }
    pub fn recover(&self, store: Arc<Store>) -> Result<()> {
        if store.queue_bytes()? > MAX_TOTAL_RECORD {
            return Err(Msg::NATIVE_TRANSFER_QUEUE_RESTORE_QUEUE_LOG_HAS_EXCEEDED.into());
        }
        let values = store.queue_records()?;
        if values.len() > MAX_JOBS {
            return Err(Msg::NATIVE_TRANSFER_QUEUE_RESTORE_QUEUE_HAS_EXCEEDED_THE.into());
        }
        let mut recovered = Vec::new();
        let mut total = 0;
        for (key, value) in values {
            if value.len() > MAX_RECORD {
                return Err(Msg::NATIVE_TRANSFER_QUEUE_TRANSFER_RESTORE_LOG_SIZE_EXCEEDED.into());
            }
            let mut r: Record = if key.starts_with("transfer:") {
                let p: Plan = serde_json::from_str(&value).map_err(|_| {
                    Msg::NATIVE_TRANSFER_QUEUE_UNABLE_TO_INTERPRET_PREVIOUS_TRANSFER.text()
                })?;
                Record {
                    version: 1,
                    root: p.clone(),
                    policy: "error".into(),
                    scanned: true,
                    nodes: vec![Node {
                        local: p.local.clone(),
                        remote: p.remote.clone(),
                        plan: p,
                        directory: false,
                        state: "pending".into(),
                        target: None,
                        prepared: true,
                        error: String::new(),
                    }],
                    order: recovered.len() as u64,
                    legacy: true,
                }
            } else {
                serde_json::from_str(&value).map_err(|_| {
                    Msg::NATIVE_TRANSFER_QUEUE_UNABLE_TO_INTERPRET_TRANSFER_QUEUE.text()
                })?
            };
            validate_record(&r)?;
            total += r.nodes.len();
            if total > MAX_ALL_NODES {
                return Err(Msg::NATIVE_TRANSFER_QUEUE_RESTORE_QUEUE_ITEM_LIMIT_EXCEEDED.into());
            }
            if !terminal(&r.root.view.status) && r.root.view.status != "cancelled" {
                r.root.view.status = "paused".into();
                r.root.view.message =
                    Msg::NATIVE_TRANSFER_QUEUE_RESTART_RECOVERY_CLICK_RETRY_TO.into();
            }
            recovered.push(Job {
                record: r,
                cancel: watch::channel(false).0,
                requested: String::new(),
                current: None,
            });
        }
        let _writing = self.writing.lock().unwrap();
        if !self.state.lock().unwrap().jobs.is_empty() {
            return Err(Msg::NATIVE_TRANSFER_QUEUE_CANNOT_RECOVER_WHILE_A_TRANSFER.into());
        }
        *self.store.lock().unwrap() = Some(store.clone());
        // Persist the migration before deleting each old record.
        for job in &recovered {
            self.persist(&job.record)?;
            store.remove_setting(&format!("transfer:{}", job.record.root.view.id))?;
        }
        self.state.lock().unwrap().jobs = recovered;
        Ok(())
    }
    /// Writes a changed copy of one record, then puts it in place.
    pub(super) fn update(&self, id: &str, change: impl FnOnce(&mut Record)) -> Result<()> {
        let _writing = self.writing.lock().unwrap();
        let mut r = self.record(id)?;
        change(&mut r);
        self.replace(r)
    }
    /// The caller holds `writing`.
    pub(super) fn replace(&self, r: Record) -> Result<()> {
        let id = r.root.view.id.clone();
        let other: usize = {
            let s = self.state.lock().unwrap();
            let others = s.jobs.iter().filter(|j| j.record.root.view.id != id);
            others.map(|j| j.record.nodes.len()).sum()
        };
        if other + r.nodes.len() > MAX_ALL_NODES {
            return Err(Msg::NATIVE_TRANSFER_QUEUE_THE_TOTAL_NUMBER_OF_QUEUE.into());
        }
        self.persist(&r)?;
        self.job(&id, |j| j.record = r)
    }
    pub(super) fn job<T>(&self, id: &str, use_job: impl FnOnce(&mut Job) -> T) -> Result<T> {
        let mut s = self.state.lock().unwrap();
        s.jobs
            .iter_mut()
            .find(|j| j.record.root.view.id == id)
            .map(use_job)
            .ok_or(Msg::NATIVE_TRANSFER_QUEUE_NO_TRANSFER_TASKS.into())
    }
}

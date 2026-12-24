//! The queue's records in SQLite, written before a change counts.
//!
//! `transfer_list` reads `state` on the main thread every moment, so nothing writes to the disk
//! while holding it. `writing` is held instead, from reading a record until its new form is in both
//! places. It is always taken before `state`.
//!
//! A folder's record holds up to 10,000 items and each file changes its own four times, so a
//! changed item is saved in a row of its own (`update_node`). Writing the whole record each time
//! wrote over 100GB for 5,000 files. The next write of the whole record takes the rows away.
use super::*;

fn unreadable() -> String {
    Msg::NATIVE_TRANSFER_QUEUE_UNABLE_TO_INTERPRET_TRANSFER_QUEUE.into()
}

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
        let mut changed = Vec::new();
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
                serde_json::from_str(&value).map_err(|_| unreadable())?
            };
            let nodes = store.queue_nodes(&key)?;
            let mut rewrite = r.legacy && key.starts_with("transfer:") || !nodes.is_empty();
            for (index, value) in &nodes {
                let node = serde_json::from_str(value).map_err(|_| unreadable())?;
                *r.nodes.get_mut(*index).ok_or_else(unreadable)? = node;
            }
            if !nodes.is_empty() {
                refresh(&mut r);
            }
            validate_record(&r)?;
            total += r.nodes.len();
            if total > MAX_ALL_NODES {
                return Err(Msg::NATIVE_TRANSFER_QUEUE_RESTORE_QUEUE_ITEM_LIMIT_EXCEEDED.into());
            }
            if !terminal(&r.root.view.status) && r.root.view.status != "cancelled" {
                rewrite |= r.root.view.status != "paused";
                r.root.view.status = "paused".into();
                r.root.view.message =
                    Msg::NATIVE_TRANSFER_QUEUE_RESTART_RECOVERY_CLICK_RETRY_TO.into();
            }
            if rewrite {
                changed.push(recovered.len());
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
        // Persist the migration before deleting each old record. The rest is saved as it is.
        for job in changed.into_iter().map(|i| &recovered[i]) {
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
    /// Saves one changed item of a record, then puts it in place.
    pub(super) fn update_node(&self, id: &str, index: usize, node: &Node) -> Result<()> {
        let _writing = self.writing.lock().unwrap();
        self.job(id, |_| ())?;
        let value = serde_json::to_string(node).map_err(failure::disk)?;
        if let Some(store) = self.store.lock().unwrap().as_ref() {
            store.set_queue_node(&format!("queue:{id}"), index, &value)?;
        }
        self.job(id, |j| {
            j.record.nodes[index] = node.clone();
            if matches!(node.state.as_str(), "completed" | "skipped") {
                refresh(&mut j.record);
            }
        })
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

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(root: &Path, files: usize) -> Record {
        let plan = |id: String, name: &str| Plan {
            view: crate::sftp::Transfer {
                id,
                status: "running".into(),
                ..Default::default()
            },
            local: root.join(name),
            remote: format!("/srv/{name}"),
            upload: true,
            destination: "server".into(),
            source: Some(Source {
                size: 10,
                modified: "1".into(),
            }),
        };
        let id = || uuid::Uuid::new_v4().to_string();
        let nodes = (0..files).map(|i| {
            let plan = plan(id(), &format!("folder/{i}"));
            let mut n = Node {
                local: plan.local.clone(),
                remote: plan.remote.clone(),
                plan,
                directory: false,
                state: "pending".into(),
                target: None,
                prepared: false,
                error: String::new(),
            };
            staging(&mut n, false);
            n
        });
        Record {
            version: 1,
            nodes: nodes.collect(),
            root: plan(id(), "folder"),
            policy: "error".into(),
            scanned: true,
            order: 1,
            legacy: false,
        }
    }
    fn open(path: &Path) -> (Transfers, Arc<Store>) {
        let store = Arc::new(Store::open(path).unwrap());
        let q = Transfers::default();
        q.recover(store.clone()).unwrap();
        (q, store)
    }
    fn add(q: &Transfers, record: &Record) -> String {
        q.persist(record).unwrap();
        q.state.lock().unwrap().jobs.push(Job {
            record: record.clone(),
            cancel: watch::channel(false).0,
            requested: String::new(),
            current: None,
        });
        record.root.view.id.clone()
    }

    #[test]
    fn a_changed_item_is_saved_alone_and_comes_back_after_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("db");
        let (q, store) = open(&path);
        let mut record = folder(dir.path(), 3);
        let id = add(&q, &record);
        let key = format!("queue:{id}");
        let whole = store.setting(&key).unwrap();
        for (index, state) in [(0, "transferring"), (0, "completed"), (1, "committing")] {
            record.nodes[index].state = state.into();
            q.update_node(&id, index, &record.nodes[index]).unwrap();
        }
        assert_eq!(q.list()[0].finished, 1);
        assert_eq!(q.list()[0].done, 10);
        assert_eq!(
            store.setting(&key).unwrap(),
            whole,
            "the record was rewritten"
        );
        assert_eq!(store.queue_nodes(&key).unwrap().len(), 2);
        drop((q, store));

        let (q, store) = open(&path);
        let states: Vec<_> = q.items(&id, 0).unwrap();
        let states: Vec<_> = states.iter().map(|i| i.status.as_str()).collect();
        assert_eq!(states, ["completed", "committing", "pending"]);
        assert_eq!(
            (q.list()[0].status.as_str(), q.list()[0].finished),
            ("paused", 1)
        );
        // Recovery saved the record whole, so the rows are gone and nothing is left to rewrite.
        assert!(store.queue_nodes(&key).unwrap().is_empty());
        assert_ne!(store.setting(&key).unwrap(), whole);
    }

    #[test]
    fn writing_or_removing_a_record_leaves_no_older_items() {
        let dir = tempfile::tempdir().unwrap();
        let (q, store) = open(&dir.path().join("db"));
        let mut record = folder(dir.path(), 2);
        let other = add(&q, &folder(&dir.path().join("other"), 2));
        let id = add(&q, &record);
        let key = format!("queue:{id}");
        let change = |record: &mut Record| {
            record.nodes[0].state = "completed".into();
            q.update_node(&id, 0, &record.nodes[0]).unwrap();
            assert_eq!(store.queue_nodes(&key).unwrap().len(), 1);
        };
        q.update_node(&other, 1, &q.record(&other).unwrap().nodes[1])
            .unwrap();
        change(&mut record);
        q.update(&id, |r| r.order = 2).unwrap();
        assert!(store.queue_nodes(&key).unwrap().is_empty());
        assert!(store.setting(&key).unwrap().contains("completed"));
        // A new order writes several records together, on another path.
        change(&mut record);
        let value = store.setting(&key).unwrap();
        store
            .save_queue_records(&[(key.clone(), value)], true)
            .unwrap();
        assert!(store.queue_nodes(&key).unwrap().is_empty());
        change(&mut record);
        store.remove_setting(&key).unwrap();
        assert!(store.queue_nodes(&key).unwrap().is_empty());
        let other = store.queue_nodes(&format!("queue:{other}")).unwrap();
        assert_eq!(other.len(), 1, "another job's items were removed");
    }

    #[test]
    fn an_item_outside_its_record_or_unreadable_is_an_error() {
        for (position, value) in [(5, None), (0, Some("{}"))] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("db");
            let (q, store) = open(&path);
            let record = folder(dir.path(), 1);
            let id = add(&q, &record);
            let node = serde_json::to_string(&record.nodes[0]).unwrap();
            store
                .set_queue_node(&format!("queue:{id}"), position, value.unwrap_or(&node))
                .unwrap();
            assert!(Transfers::default().recover(store).is_err());
        }
    }

    #[test]
    fn starting_again_rewrites_only_what_changed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("db");
        let (q, store) = open(&path);
        for status in ["running", "completed", "cancelled"] {
            let mut record = folder(&dir.path().join(status), 1);
            record.root.view.status = status.into();
            add(&q, &record);
        }
        drop((q, store));
        rusqlite::Connection::open(&path)
            .unwrap()
            .execute_batch("CREATE TABLE written(key TEXT); CREATE TRIGGER count_writes AFTER UPDATE ON settings BEGIN INSERT INTO written VALUES(NEW.key); END;")
            .unwrap();
        let writes = || {
            rusqlite::Connection::open(&path)
                .unwrap()
                .query_row("SELECT count(*) FROM written", [], |r| r.get::<_, i64>(0))
                .unwrap()
        };
        drop(open(&path));
        assert_eq!(writes(), 1, "only the running job became paused");
        drop(open(&path));
        assert_eq!(writes(), 1, "a second start had nothing to change");
    }
}

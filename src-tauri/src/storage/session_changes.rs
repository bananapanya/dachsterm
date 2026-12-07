use super::{Group, Profile, Result, Store, db_error, profile_data};
use crate::ui_text::MessageKey as Msg;
use rusqlite::params;

impl Store {
    /// Apply validated edits together, keeping each session's credential and connection history.
    pub(crate) fn update_profiles(&self, changes: &[Profile]) -> Result<()> {
        self.transaction(|tx| {
            let mut update = tx
                .prepare("UPDATE profiles SET data=?1, group_id=?2 WHERE id=?3")
                .map_err(db_error)?;
            for profile in changes {
                let data = profile_data(profile)
                    .map_err(|_| Msg::NATIVE_SESSION_MANAGEMENT_SERIALIZATION_ERROR.text())?;
                update
                    .execute(params![data, profile.group_id, profile.id])
                    .map_err(db_error)?;
            }
            Ok(())
        })
    }

    pub(crate) fn upsert_group(&self, group: &Group) -> Result<()> {
        self.transaction(|tx| {
            tx.execute(
                "INSERT INTO groups(id,name,parent_id,sort_order) VALUES(?1,?2,?3,?4)
                 ON CONFLICT(id) DO UPDATE SET
                     name=excluded.name, parent_id=excluded.parent_id, sort_order=excluded.sort_order",
                params![group.id, group.name, group.parent_id, group.sort_order],
            )
            .map_err(db_error)?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn updating_a_group_moves_and_reorders_its_existing_row() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        let parent = Group {
            id: "parent".into(),
            name: "Parent".into(),
            parent_id: None,
            sort_order: 0,
        };
        let mut child = Group {
            id: "child".into(),
            name: "Before".into(),
            parent_id: None,
            sort_order: 0,
        };
        store.upsert_group(&parent).unwrap();
        store.upsert_group(&child).unwrap();
        child.name = "After".into();
        child.parent_id = Some(parent.id);
        child.sort_order = 3;
        store.upsert_group(&child).unwrap();
        let groups = store.list().unwrap().groups;
        assert_eq!(groups.len(), 2);
        let updated = groups.iter().find(|g| g.id == child.id).unwrap();
        assert_eq!(updated.name, child.name);
        assert_eq!(updated.parent_id, child.parent_id);
        assert_eq!(updated.sort_order, child.sort_order);
    }
}

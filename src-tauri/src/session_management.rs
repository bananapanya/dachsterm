use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState,
    blocking::blocking,
    storage::{Group, Profile, Result, Store, db_error},
};
use rusqlite::params;
use serde::{Deserialize, Serialize};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Options {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub encoding: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timeout: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keepalive: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub jump_ids: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub favorite: Option<bool>,
    /// Empty string moves to the root; absent means leave unchanged.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sort_order: Option<i32>,
}
impl Options {
    pub fn apply(&self, p: &mut Profile) -> Result<()> {
        macro_rules! field { ($($f:ident),*) => { $(if let Some(v) = &self.$f { p.$f = v.clone(); })* }; }
        field!(
            port, auth, key_path, encoding, timeout, keepalive, jump_ids, tags, favorite,
            sort_order
        );
        if let Some(g) = &self.group_id {
            p.group_id = (!g.is_empty()).then(|| g.clone());
        }
        p.validate()
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Template {
    pub id: String,
    pub name: String,
    pub options: Options,
}
impl Template {
    pub fn validate(&self, profiles: &[Profile], groups: &[Group]) -> Result<()> {
        if self.id.is_empty()
            || self.id.len() > 200
            || self.name.trim().is_empty()
            || self.name.len() > 200
        {
            return Err(Msg::NATIVE_SESSION_MANAGEMENT_TEMPLATE_ID_NAME_ERROR.into());
        }
        // Reuse the profile validator without constructing or copying credentials.
        let mut p: Profile = serde_json::from_value(serde_json::json!({
            "id":format!("template:{}",self.id), "name":"template", "host":"template.invalid", "port":22,
            "username":"template", "auth":"password", "keyPath":"", "groupId":null,
            "favorite":false, "timeout":15,"keepalive":15
        })).map_err(|_| Msg::NATIVE_SESSION_MANAGEMENT_TEMPLATE_VALIDATION_ERROR.text())?;
        self.options.apply(&mut p)?;
        if p.group_id
            .as_ref()
            .is_some_and(|id| !groups.iter().any(|g| &g.id == id))
        {
            return Err(Msg::NATIVE_SESSION_MANAGEMENT_TEMPLATE_GROUP_REFERENCE_ERROR.into());
        }
        crate::routes::resolve(&p, profiles)?;
        Ok(())
    }
}
pub fn templates(store: &Store) -> Result<Vec<Template>> {
    let value = store.setting("session_templates")?;
    if value == "null" {
        return Ok(vec![]);
    }
    serde_json::from_str(&value)
        .map_err(|_| Msg::NATIVE_SESSION_MANAGEMENT_TEMPLATE_STORAGE_FORMAT_ERROR.into())
}
pub fn validate_groups(groups: &[Group]) -> Result<()> {
    if groups.len() > 100 {
        return Err(Msg::NATIVE_SESSION_MANAGEMENT_GROUPS_CAN_HAVE_A_MAXIMUM.into());
    }
    let mut ids = std::collections::HashSet::new();
    for g in groups {
        if g.id.is_empty()
            || g.id.len() > 200
            || g.name.trim().is_empty()
            || g.name.len() > 100
            || !ids.insert(&g.id)
        {
            return Err(Msg::NATIVE_SESSION_MANAGEMENT_GROUP_ID_OR_NAME_ERROR.into());
        }
        let mut seen = std::collections::HashSet::from([g.id.as_str()]);
        let mut parent = g.parent_id.as_deref();
        while let Some(id) = parent {
            if !seen.insert(id) || seen.len() > 16 {
                return Err(Msg::NATIVE_SESSION_MANAGEMENT_GROUP_CYCLE_DETECTED_OR_MORE.into());
            }
            parent = groups
                .iter()
                .find(|p| p.id == id)
                .ok_or(Msg::NATIVE_SESSION_MANAGEMENT_NO_PARENT_GROUP_EXISTS.text())?
                .parent_id
                .as_deref();
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn session_templates(app: tauri::AppHandle) -> Result<Vec<Template>> {
    blocking(app, |state| templates(&state.store)).await
}
#[tauri::command]
pub async fn template_save(app: tauri::AppHandle, template: Template, remove: bool) -> Result<()> {
    blocking(app, move |state| save_template(state, template, remove)).await
}
fn save_template(state: &AppState, template: Template, remove: bool) -> Result<()> {
    let _guard = state.mutation.lock().unwrap();
    let mut all = templates(&state.store)?;
    all.retain(|t| t.id != template.id);
    if !remove {
        let snapshot = state.store.list()?;
        template.validate(&snapshot.profiles, &snapshot.groups)?;
        all.push(template);
    }
    if all.len() > 100 {
        return Err(Msg::NATIVE_SESSION_MANAGEMENT_TEMPLATES_CAN_HAVE_A_MAXIMUM.into());
    }
    crate::maintenance::snapshot(&state.store, &state.directory)?;
    state.store.set_setting(
        "session_templates",
        &serde_json::to_string(&all)
            .map_err(|_| Msg::NATIVE_SESSION_MANAGEMENT_TEMPLATE_SERIALIZATION_ERROR.text())?,
    )
}

pub fn batch(store: &Store, expected: Vec<Profile>, options: Options) -> Result<usize> {
    if expected.is_empty() || expected.len() > 500 {
        return Err(Msg::NATIVE_SESSION_MANAGEMENT_TARGETS_MUST_BE_BETWEEN1.into());
    }
    let mut snapshot = store.list()?;
    let mut changes = Vec::new();
    let mut ids = std::collections::HashSet::new();
    for old in expected {
        if !ids.insert(old.id.clone()) {
            return Err(Msg::NATIVE_SESSION_MANAGEMENT_DUPLICATE_TARGETS.into());
        }
        let p = snapshot
            .profiles
            .iter_mut()
            .find(|p| p.id == old.id)
            .ok_or(Msg::NATIVE_SESSION_MANAGEMENT_TARGET_SESSION_HAS_BEEN_DELETED.text())?;
        if serde_json::to_value(&*p).ok() != serde_json::to_value(&old).ok() {
            return Err(Msg::NATIVE_SESSION_MANAGEMENT_SESSION_HAS_BEEN_MODIFIED_AFTER.into());
        }
        options.apply(p)?;
        if p.group_id
            .as_ref()
            .is_some_and(|id| !snapshot.groups.iter().any(|g| &g.id == id))
        {
            return Err(Msg::NATIVE_SESSION_MANAGEMENT_GROUP_REFERENCE_ERROR.into());
        }
        // Never silently reuse a credential at a changed identity or endpoint.
        if old.has_secret
            && (p.port != old.port
                || p.auth != old.auth
                || p.key_path != old.key_path
                || p.jump_ids != old.jump_ids)
        {
            return Err(Msg::NATIVE_SESSION_MANAGEMENT_TO_CHANGE_PORT_AUTHENTICATION_OR.into());
        }
        changes.push(p.clone());
    }
    crate::routes::validate(&snapshot.profiles)?;
    store.transaction(|tx| {
        for mut p in changes {
            p.has_secret = false;
            p.last_connected = None;
            tx.execute(
                "UPDATE profiles SET data=?1,group_id=?2 WHERE id=?3",
                params![
                    serde_json::to_string(&p)
                        .map_err(|_| Msg::NATIVE_SESSION_MANAGEMENT_SERIALIZATION_ERROR.text())?,
                    p.group_id,
                    p.id
                ],
            )
            .map_err(db_error)?;
        }
        Ok(())
    })?;
    Ok(ids.len())
}
#[tauri::command]
pub async fn session_batch(
    app: tauri::AppHandle,
    expected: Vec<Profile>,
    options: Options,
) -> Result<usize> {
    blocking(app, move |state| {
        let _guard = state.mutation.lock().unwrap();
        crate::maintenance::snapshot(&state.store, &state.directory)?;
        batch(&state.store, expected, options)
    })
    .await
}

#[tauri::command]
pub async fn group_update(app: tauri::AppHandle, group: Group) -> Result<()> {
    blocking(app, move |state| update_group(state, group)).await
}
fn update_group(state: &AppState, group: Group) -> Result<()> {
    let _guard = state.mutation.lock().unwrap();
    let mut groups = state.store.list()?.groups;
    groups.retain(|g| g.id != group.id);
    groups.push(group.clone());
    validate_groups(&groups)?;
    crate::maintenance::snapshot(&state.store, &state.directory)?;
    state.store.transaction(|tx| {
        tx.execute("INSERT INTO groups(id,name,parent_id,sort_order) VALUES(?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET name=?2,parent_id=?3,sort_order=?4",params![group.id,group.name,group.parent_id,group.sort_order]).map_err(db_error)?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hierarchy_cycle_orphan_and_depth_rejected() {
        let mut groups: Vec<_> = (0..16)
            .map(|i| Group {
                id: i.to_string(),
                name: i.to_string(),
                parent_id: if i == 0 {
                    None
                } else {
                    Some((i - 1).to_string())
                },
                sort_order: 0,
            })
            .collect();
        assert!(validate_groups(&groups).is_ok());
        groups[0].parent_id = Some("15".into());
        assert!(validate_groups(&groups).is_err());
        groups[0].parent_id = Some("absent".into());
        assert!(validate_groups(&groups).is_err());
    }
    #[test]
    fn batch_is_atomic_and_rejects_stale_preview() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        let a = store.save(crate::storage::tests::profile(), None).unwrap();
        let b = store.save(crate::storage::tests::profile(), None).unwrap();
        rusqlite::Connection::open(dir.path().join("db")).unwrap().execute_batch(&format!("CREATE TRIGGER fail BEFORE UPDATE ON profiles WHEN old.id='{}' BEGIN SELECT RAISE(ABORT,'injected'); END",b.id)).unwrap();
        assert!(
            batch(
                &store,
                vec![a.clone(), b],
                Options {
                    tags: Some(vec!["prod".into()]),
                    ..Default::default()
                }
            )
            .is_err()
        );
        assert!(store.profile(&a.id).unwrap().tags.is_empty());
        let mut stale = a;
        stale.name = "stale".into();
        assert!(batch(&store, vec![stale], Options::default()).is_err());
    }
}

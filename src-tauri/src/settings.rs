use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState,
    blocking::blocking,
    storage::{Group, Profile, Result, Store, db_error},
    tunnels::{Config, Status},
};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::State;
impl Store {
    pub fn setting(&self, key: &str) -> Result<String> {
        self.0
            .lock()
            .unwrap()
            .query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
                r.get(0)
            })
            .optional()
            .map_err(db_error)
            .map(|v| v.unwrap_or("null".into()))
    }
    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.0.lock().unwrap().execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",params![key,value]).map_err(db_error)?;
        Ok(())
    }
    /// Saved tunnels; none when the list was never saved. A damaged list is an error, not an
    /// empty one: saving over it would lose every tunnel the user still expects.
    pub fn tunnel_configs(&self) -> Result<Vec<Config>> {
        let value = self.setting("tunnels")?;
        if value == "null" {
            return Ok(Vec::new());
        }
        serde_json::from_str(&value)
            .map_err(|_| Msg::NATIVE_SETTINGS_SAVED_TUNNEL_SETTINGS_ARE_DAMAGED.into())
    }
}
#[tauri::command]
pub async fn tunnel_configs(app: tauri::AppHandle) -> Result<Vec<Config>> {
    blocking(app, |state| state.store.tunnel_configs()).await
}
#[tauri::command]
pub async fn tunnel_save(app: tauri::AppHandle, configs: Vec<Config>) -> Result<()> {
    blocking(app, move |state| save_tunnels(state, configs)).await
}
fn save_tunnels(state: &AppState, configs: Vec<Config>) -> Result<()> {
    let _guard = state.mutation.lock().unwrap();
    if configs.len() > 128 {
        return Err(Msg::NATIVE_SETTINGS_TUNNEL_SETTINGS_CAN_STORE_UP.into());
    }
    let mut ids = std::collections::HashSet::new();
    for c in &configs {
        c.validate()?;
        state.store.profile(&c.profile_id)?;
        if !ids.insert(&c.id) {
            return Err(Msg::NATIVE_SETTINGS_DUPLICATE_TUNNEL_ID.into());
        }
    }
    crate::maintenance::snapshot(&state.store, &state.directory)?;
    state.store.set_setting(
        "tunnels",
        &serde_json::to_string(&configs)
            .map_err(|_| Msg::NATIVE_SETTINGS_SETTINGS_SERIALIZATION_FAILED.text())?,
    )
}
#[tauri::command]
pub async fn tunnel_start(
    state: State<'_, AppState>,
    id: String,
    config: Config,
) -> Result<String> {
    if state.connections.control(&id)?.profile.id != config.profile_id {
        return Err(Msg::NATIVE_SETTINGS_MISMATCHED_TUNNEL_SESSION_TARGET.into());
    }
    state
        .tunnels
        .start(state.connections.clone(), id, config)
        .await
}
#[tauri::command]
pub fn tunnel_stop(state: State<AppState>, id: String) {
    state.tunnels.stop(&id)
}
#[tauri::command]
pub fn tunnel_list(state: State<AppState>) -> Vec<Status> {
    state.tunnels.list()
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Bundle {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<String>,
    pub version: u32,
    pub profiles: Vec<Profile>,
    pub groups: Vec<Group>,
    pub tunnels: Vec<Config>,
    #[serde(default)]
    pub templates: Vec<crate::session_management::Template>,
}
#[tauri::command]
pub async fn config_export(state: State<'_, AppState>) -> Result<bool> {
    let data = {
        let _guard = state.mutation.lock().unwrap();
        export(&state.store)?
    };
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_file_name("dachsterm-sessions.json")
        .add_filter("JSON", &["json"])
        .save_file()
        .await
    else {
        return Ok(false);
    };
    crate::maintenance::atomic_write(file.path(), &data)?;
    Ok(true)
}
pub fn export(store: &Store) -> Result<Vec<u8>> {
    let mut snapshot = store.list()?;
    for p in &mut snapshot.profiles {
        p.has_secret = false;
        p.last_connected = None;
        p.tmux_session.clear();
        p.forward_agent = false;
        p.forward_login_key = true;
        p.forward_keys.clear();
        p.forward_system_agent = true;
        p.forward_git_credentials = false;
        p.forward_x11 = false;
        p.x11_display.clear();
        p.open_as = None;
        p.workspace = Default::default();
        p.kube = None;
        if let Some(proxy) = &mut p.proxy {
            proxy.clear_secret();
        }
    }
    let tunnels = store
        .tunnel_configs()?
        .into_iter()
        .filter(|c| snapshot.profiles.iter().any(|p| p.id == c.profile_id))
        .collect();
    let data = serde_json::to_vec_pretty(&Bundle {
        format: Some("dachsterm.sessions".into()),
        version: CURRENT_VERSION,
        templates: crate::session_management::templates(store)?,
        profiles: snapshot.profiles,
        groups: snapshot.groups,
        tunnels,
    })
    .map_err(|_| Msg::NATIVE_SETTINGS_EXPORT_FAILED.text())?;
    if data.len() > crate::maintenance::MAX_CONFIG_BYTES {
        return Err(Msg::NATIVE_SETTINGS_CONFIGURATION_BACKUP_MUST_BE_UNDER.into());
    }
    Ok(data)
}
pub fn import(store: &Store, data: &[u8]) -> Result<usize> {
    if data.len() > crate::maintenance::MAX_CONFIG_BYTES {
        return Err(Msg::NATIVE_SETTINGS_SETTINGS_FILE_MUST_BE_UNDER.into());
    }
    let mut bundle: Bundle = serde_json::from_slice(data)
        .map_err(|_| Msg::NATIVE_SETTINGS_CONFIGURATION_SCHEMA_ERROR_SECRET_INFORMATION.text())?;
    validate_bundle(&bundle)?;
    apply_bundle(store, &mut bundle, &[])
}
/// The session file version this app writes (docs/session-transfer.md).
pub(crate) const CURRENT_VERSION: u32 = 4;
pub(crate) fn validate_bundle(bundle: &Bundle) -> Result<()> {
    if !matches!(
        (bundle.version, bundle.format.as_deref()),
        (1, None) | (2..=CURRENT_VERSION, Some("dachsterm.sessions"))
    ) || bundle.profiles.len() > 500
        || bundle.groups.len() > 100
        || bundle.tunnels.len() > 128
    {
        return Err(Msg::NATIVE_SETTINGS_CONFIGURATION_VERSION_OR_ITEM_COUNT.into());
    }
    if bundle.templates.len() > 100 {
        return Err(Msg::NATIVE_SETTINGS_TEMPLATE_COUNT_LIMIT.into());
    }
    if bundle.version < 3
        && (!bundle.templates.is_empty()
            || bundle
                .groups
                .iter()
                .any(|g| g.parent_id.is_some() || g.sort_order != 0)
            || bundle
                .profiles
                .iter()
                .any(|p| !p.jump_ids.is_empty() || !p.tags.is_empty() || p.sort_order != 0))
    {
        return Err(Msg::NATIVE_SETTINGS_HIERARCHICAL_STRUCTURE_TAGS_TEMPLATES_AND.into());
    }
    if bundle.version < 4
        && bundle
            .profiles
            .iter()
            .any(|p| p.proxy.is_some() || !p.cert_path.is_empty() || p.agent_source != "system")
    {
        return Err(Msg::NATIVE_SETTINGS_PROXY_CERTIFICATE_AND_PAGEANT_SETTINGS.into());
    }
    if bundle.version < 4 && bundle.profiles.iter().any(|p| p.terminal_only()) {
        return Err(Msg::NATIVE_SETTINGS_TELNET_AND_SERIAL_SESSIONS_REQUIRE.into());
    }
    crate::session_management::validate_groups(&bundle.groups)?;
    crate::routes::validate(&bundle.profiles)?;
    let mut template_ids = std::collections::HashSet::new();
    for t in &bundle.templates {
        if !template_ids.insert(&t.id) {
            return Err(Msg::NATIVE_SETTINGS_DUPLICATE_TEMPLATE_ID.into());
        }
        t.validate(&bundle.profiles, &bundle.groups)?;
    }
    let mut profiles = std::collections::HashSet::new();
    let mut groups = std::collections::HashSet::new();
    let mut tunnels = std::collections::HashSet::new();
    for g in &bundle.groups {
        if g.id.is_empty()
            || g.id.len() > 200
            || g.name.trim().is_empty()
            || g.name.len() > 100
            || !groups.insert(&g.id)
        {
            return Err(Msg::NATIVE_SETTINGS_GROUP_DATA_ERROR.into());
        }
    }
    for p in &bundle.profiles {
        p.validate()?;
        if p.id.is_empty()
            || p.id.len() > 200
            || p.has_secret
            || p.proxy.as_ref().and_then(|x| x.secret_ref()).is_some()
            || !profiles.insert(&p.id)
            || p.group_id.as_ref().is_some_and(|id| !groups.contains(id))
        {
            return Err(Msg::NATIVE_SETTINGS_SESSION_ID_CREDENTIALS_OR_GROUP.into());
        }
    }
    for c in &bundle.tunnels {
        c.validate()?;
        if c.id.is_empty()
            || c.id.len() > 200
            || !tunnels.insert(&c.id)
            || !profiles.contains(&c.profile_id)
            || !bundle
                .profiles
                .iter()
                .any(|p| p.id == c.profile_id && p.protocol == "ssh")
        {
            return Err(Msg::NATIVE_SETTINGS_TUNNEL_ID_OR_SSH_SESSION.into());
        }
    }
    Ok(())
}
/// A path that Windows opens over the network, such as `\\server\share\key` or `//server/key`.
/// Mixed separators count too, because Windows accepts either.
fn network_path(path: &str) -> bool {
    let mut chars = path.chars();
    matches!(
        (chars.next(), chars.next()),
        (Some('\\' | '/'), Some('\\' | '/'))
    )
}
/// A file from someone else must not make a connection open `\\host\...`: Windows would send
/// this PC's sign-in to that host. Paths the user types in the edit dialog are still allowed, and
/// a recovery snapshot holds only the user's own settings, so it does not come through here.
pub(crate) fn check_import_paths(bundle: &Bundle) -> Result<()> {
    let profile = bundle.profiles.iter().find(|p| {
        let forward_keys = p.forward_keys.iter().map(|k| &k.path);
        [&p.key_path, &p.tls_ca_path, &p.cert_path]
            .into_iter()
            .chain(forward_keys)
            .any(|path| network_path(path))
    });
    let template =
        (bundle.templates.iter()).find(|t| t.options.key_path.as_deref().is_some_and(network_path));
    match profile.map(|p| &p.name).or(template.map(|t| &t.name)) {
        Some(name) => {
            Err(Msg::NATIVE_SETTINGS_THE_KEY_OR_CERTIFICATE_FILE.format(&[("name", &name)]))
        }
        None => Ok(()),
    }
}
/// The checks for a bundle that arrives from a file the user picked.
pub(crate) fn validate_import(bundle: &Bundle) -> Result<()> {
    validate_bundle(bundle)?;
    check_import_paths(bundle)
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Merge {
    pub source_id: String,
    pub expected: Profile,
}
pub(crate) fn apply_bundle(store: &Store, bundle: &mut Bundle, merges: &[Merge]) -> Result<usize> {
    validate_bundle(bundle)?;
    let existing = store.list()?;
    if existing.groups.len() + bundle.groups.len() > 100 {
        return Err(Msg::NATIVE_SETTINGS_YOU_CAN_STORE_UP_TO.into());
    }
    let mut merge_ids = std::collections::HashSet::new();
    let mut target_ids = std::collections::HashSet::new();
    for m in merges {
        let target = existing
            .profiles
            .iter()
            .find(|p| p.id == m.expected.id)
            .ok_or(Msg::NATIVE_SETTINGS_NO_MERGE_TARGET_FOUND.text())?;
        if serde_json::to_value(target).ok() != serde_json::to_value(&m.expected).ok() {
            return Err(Msg::NATIVE_SETTINGS_MERGE_TARGET_HAS_CHANGED_PLEASE.into());
        }
        let source = bundle
            .profiles
            .iter()
            .find(|p| p.id == m.source_id)
            .ok_or(Msg::NATIVE_SETTINGS_NO_MERGE_SOURCE_FOUND.text())?;
        if !merge_ids.insert(&m.source_id)
            || !target_ids.insert(&m.expected.id)
            || source.host != target.host
            || source.port != target.port
            || source.username != target.username
            || source.protocol != target.protocol
            || source.auth != target.auth
            || source.key_path != target.key_path
            || source.tls_ca_path != target.tls_ca_path
        {
            return Err(Msg::NATIVE_SETTINGS_MERGING_IS_ONLY_ALLOWED_BETWEEN.into());
        }
    }
    let mut profile_ids = std::collections::HashMap::new();
    let mut group_ids = std::collections::HashMap::new();
    for g in &bundle.groups {
        if g.name.trim().is_empty()
            || g.name.len() > 100
            || group_ids
                .insert(g.id.clone(), uuid::Uuid::new_v4().to_string())
                .is_some()
        {
            return Err(Msg::NATIVE_SETTINGS_GROUP_DATA_ERROR.into());
        }
    }
    for p in &bundle.profiles {
        p.validate()?;
        if p.has_secret
            || profile_ids
                .insert(p.id.clone(), uuid::Uuid::new_v4().to_string())
                .is_some()
        {
            return Err(Msg::NATIVE_SETTINGS_SESSION_DATA_ERROR.into());
        }
        if p.group_id
            .as_ref()
            .is_some_and(|id| !group_ids.contains_key(id))
        {
            return Err(Msg::NATIVE_SETTINGS_GROUP_REFERENCE_ERROR.into());
        }
    }
    for m in merges {
        profile_ids.insert(m.source_id.clone(), m.expected.id.clone());
    }
    let mut combined = existing.profiles.clone();
    for p in &bundle.profiles {
        let mut p = p.clone();
        p.id = profile_ids[&p.id].clone();
        p.jump_ids = p
            .jump_ids
            .iter()
            .map(|id| profile_ids[id].clone())
            .collect();
        if existing
            .profiles
            .iter()
            .any(|old| old.id == p.id && old.has_secret && old.jump_ids != p.jump_ids)
        {
            return Err(Msg::NATIVE_SETTINGS_THE_RELATIONSHIP_BETWEEN_SESSIONS_WITH.into());
        }
        combined.retain(|old| old.id != p.id);
        combined.push(p);
    }
    crate::routes::validate(&combined)?;
    if combined.len() > 500 {
        return Err(Msg::NATIVE_SETTINGS_YOU_CAN_STORE_UP_TO500.into());
    }
    let mut all_templates = crate::session_management::templates(store)?;
    for t in &bundle.templates {
        let mut t = t.clone();
        t.id = uuid::Uuid::new_v4().to_string();
        if let Some(ids) = &mut t.options.jump_ids {
            *ids = ids.iter().map(|id| profile_ids[id].clone()).collect();
        }
        if let Some(id) = &mut t.options.group_id
            && !id.is_empty()
        {
            *id = group_ids[id].clone();
        }
        all_templates.push(t);
    }
    if all_templates.len() > 100 {
        return Err(Msg::NATIVE_SETTINGS_TEMPLATE_COUNT_LIMIT2.into());
    }
    let mut configs = store.tunnel_configs()?;
    for c in &mut bundle.tunnels {
        c.validate()?;
        c.profile_id = profile_ids
            .get(&c.profile_id)
            .ok_or(Msg::NATIVE_SETTINGS_TUNNEL_SESSION_REFERENCE_ERROR.text())?
            .clone();
        c.id = uuid::Uuid::new_v4().to_string();
        c.auto_start = false;
    }
    configs.append(&mut bundle.tunnels);
    if configs.len() > 128 {
        return Err(Msg::NATIVE_SETTINGS_TOTAL_TUNNEL_CONFIGURATION_LIMIT.into());
    }
    let mut db = store.0.lock().unwrap();
    let tx = db.transaction().map_err(db_error)?;
    tx.execute_batch("PRAGMA defer_foreign_keys=ON;")
        .map_err(db_error)?;
    for g in bundle.groups.drain(..) {
        tx.execute(
            "INSERT INTO groups(id,name,parent_id,sort_order) VALUES(?1,?2,?3,?4)",
            params![
                group_ids[&g.id],
                g.name,
                g.parent_id.map(|id| group_ids[&id].clone()),
                g.sort_order
            ],
        )
        .map_err(db_error)?;
    }
    let count = bundle.profiles.len();
    for mut p in bundle.profiles.drain(..) {
        p.id = profile_ids[&p.id].clone();
        p.jump_ids = p
            .jump_ids
            .iter()
            .map(|id| profile_ids[id].clone())
            .collect();
        p.group_id = p.group_id.map(|id| group_ids[&id].clone());
        p.has_secret = false;
        p.last_connected = None;
        // A file cannot choose these. Merging into a saved session keeps what the user set there.
        let saved = existing.profiles.iter().find(|old| old.id == p.id);
        p.tmux_session = saved.map_or_else(String::new, |old| old.tmux_session.clone());
        p.forward_agent = saved.is_some_and(|old| old.forward_agent);
        p.forward_login_key = saved.is_none_or(|old| old.forward_login_key);
        p.forward_keys = saved.map_or_else(Vec::new, |old| old.forward_keys.clone());
        p.forward_system_agent = saved.is_none_or(|old| old.forward_system_agent);
        p.forward_git_credentials = saved.is_some_and(|old| old.forward_git_credentials);
        p.forward_x11 = saved.is_some_and(|old| old.forward_x11);
        p.x11_display = saved.map_or_else(String::new, |old| old.x11_display.clone());
        p.workspace = saved.map_or_else(Default::default, |old| old.workspace);
        p.open_as = saved.and_then(|old| old.open_as);
        p.kube = saved.and_then(|old| old.kube.clone());
        if let Some(proxy) = &mut p.proxy {
            proxy.keep_secret(saved.and_then(|old| old.proxy.as_ref()));
        }
        // A merge that changes the proxy leaves its saved password to the cleanup.
        for dropped in saved.iter().flat_map(|old| old.data_refs()) {
            if !p.data_refs().any(|kept| kept == dropped) {
                tx.execute("INSERT OR IGNORE INTO credential_gc VALUES(?)", [dropped])
                    .map_err(db_error)?;
            }
        }
        tx.execute(
            "INSERT INTO profiles(id,data,group_id) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET data=?2,group_id=?3",
            params![
                p.id,
                serde_json::to_string(&p).map_err(|_| Msg::NATIVE_SETTINGS_SESSION_SERIALIZATION_ERROR.text())?,
                p.group_id
            ],
        )
        .map_err(db_error)?;
    }
    tx.execute("INSERT INTO settings(key,value) VALUES('tunnels',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[serde_json::to_string(&configs).map_err(|_|Msg::NATIVE_SETTINGS_SETTINGS_SERIALIZATION_FAILED.text())?]).map_err(db_error)?;
    tx.execute("INSERT INTO settings(key,value) VALUES('session_templates',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[serde_json::to_string(&all_templates).map_err(|_|Msg::NATIVE_SETTINGS_TEMPLATE_SERIALIZATION_ERROR.text())?]).map_err(db_error)?;
    tx.commit().map_err(db_error)?;
    Ok(count)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn telnet_sessions_need_v4_and_never_a_password() {
        let mut p = Profile::imported("switch", "sw.example", "", 23);
        p.protocol = "telnet".into();
        p.auth = "interactive".into();
        let mut bundle = Bundle {
            format: Some("dachsterm.sessions".into()),
            version: 3,
            profiles: vec![p.clone()],
            groups: vec![],
            tunnels: vec![],
            templates: vec![],
        };
        assert!(validate_bundle(&bundle).is_err_and(|e| e.contains("v4")));
        bundle.version = CURRENT_VERSION;
        validate_bundle(&bundle).unwrap();
        p.auth = "password".into();
        assert!(p.validate().is_err());
    }
    #[test]
    fn v3_templates_hierarchy_merge_and_credentials_are_atomic() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        let existing = store
            .save(
                crate::storage::tests::profile(),
                Some("test-reference-only".into()),
            )
            .unwrap();
        let mut p = existing.clone();
        p.id = "import".into();
        p.name = "merged".into();
        p.has_secret = false;
        p.tags = vec!["prod".into()];
        p.group_id = Some("child".into());
        let template = crate::session_management::Template {
            id: "template".into(),
            name: "defaults".into(),
            options: crate::session_management::Options {
                group_id: Some("child".into()),
                jump_ids: Some(vec!["import".into()]),
                ..Default::default()
            },
        };
        let bundle = Bundle {
            format: Some("dachsterm.sessions".into()),
            version: 3,
            profiles: vec![p],
            groups: vec![
                Group {
                    id: "child".into(),
                    name: "Child".into(),
                    parent_id: Some("root".into()),
                    sort_order: 1,
                },
                Group {
                    id: "root".into(),
                    name: "Root".into(),
                    parent_id: None,
                    sort_order: 0,
                },
            ],
            tunnels: vec![],
            templates: vec![template],
        };
        let merges = vec![Merge {
            source_id: "import".into(),
            expected: existing.clone(),
        }];
        store.0.lock().unwrap().execute_batch("CREATE TRIGGER fail_templates BEFORE INSERT ON settings WHEN new.key='session_templates' BEGIN SELECT RAISE(ABORT,'injected'); END").unwrap();
        assert!(apply_bundle(&store, &mut bundle.clone(), &merges).is_err());
        assert!(store.list().unwrap().groups.is_empty());
        assert_eq!(store.profile(&existing.id).unwrap().name, existing.name);
        store
            .0
            .lock()
            .unwrap()
            .execute_batch("DROP TRIGGER fail_templates")
            .unwrap();
        apply_bundle(&store, &mut bundle.clone(), &merges).unwrap();
        let saved = store.profile(&existing.id).unwrap();
        assert_eq!(saved.name, "merged");
        assert!(saved.has_secret);
        assert_eq!(
            store.secret_ref(&saved.id).unwrap().as_deref(),
            Some("test-reference-only")
        );
        let templates = crate::session_management::templates(&store).unwrap();
        assert_ne!(templates[0].id, "template");
        assert_eq!(
            templates[0].options.jump_ids.as_ref().unwrap(),
            &vec![existing.id.clone()]
        );
        let exported = export(&store).unwrap();
        assert!(!String::from_utf8_lossy(&exported).contains("test-reference-only"));
        let copy = Store::open(&dir.path().join("copy")).unwrap();
        import(&copy, &exported).unwrap();
        assert_eq!(copy.list().unwrap().groups.len(), 2);
        assert!(!copy.list().unwrap().profiles[0].has_secret);
        assert!(
            apply_bundle(&store, &mut bundle.clone(), &merges).is_err(),
            "stale merge must fail"
        );
    }
    #[test]
    fn a_damaged_tunnel_list_is_an_error_not_an_empty_one() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        assert!(store.tunnel_configs().unwrap().is_empty());
        store.set_setting("tunnels", "{not json").unwrap();
        assert!(store.tunnel_configs().is_err());
        store.set_setting("tunnels", "[]").unwrap();
        assert!(store.tunnel_configs().unwrap().is_empty());
    }
    #[test]
    fn import_failure_rolls_back_profiles_groups_and_tunnels() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        let mut profile = crate::storage::tests::profile();
        profile.id = "old-id".into();
        profile.group_id = Some("old-group".into());
        let data = serde_json::to_vec(&Bundle {
            format: None,
            version: 1,
            profiles: vec![profile],
            groups: vec![Group {
                id: "old-group".into(),
                name: "group".into(),
                parent_id: None,
                sort_order: 0,
            }],
            tunnels: vec![],
            templates: vec![],
        })
        .unwrap();
        store.0.lock().unwrap().execute_batch("CREATE TRIGGER fail_settings BEFORE INSERT ON settings BEGIN SELECT RAISE(ABORT, 'injected'); END;").unwrap();
        assert!(import(&store, &data).is_err());
        let state = store.list().unwrap();
        assert!(state.profiles.is_empty());
        assert!(state.groups.is_empty());
        assert!(store.tunnel_configs().unwrap().is_empty());
    }
    #[test]
    fn a_session_file_cannot_set_tmux_and_a_merge_keeps_the_saved_value() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        let mut saved = crate::storage::tests::profile();
        saved.tmux_session = "mine".into();
        saved.forward_agent = true;
        saved.forward_login_key = false;
        saved.forward_system_agent = false;
        saved.forward_git_credentials = true;
        saved.forward_keys = vec![crate::storage::ForwardKey {
            path: "git-key".into(),
            secret_ref: None,
        }];
        saved.workspace = crate::kube::Workspace::Kubernetes;
        saved.open_as = Some(crate::storage::OpenAs::Chat);
        saved.kube = Some(crate::kube::KubeSettings {
            context: "prod".into(),
            namespace: String::new(),
            kubectl: "/k".into(),
            kubeconfig: "/saved-kubeconfig".into(),
            operate: true,
        });
        let saved = store.save(saved, None).unwrap();
        let exported = String::from_utf8(export(&store).unwrap()).unwrap();
        assert!(!exported.contains("workspace") && !exported.contains("saved-kubeconfig"));
        assert!(
            !exported.contains("tmuxSession") && !exported.contains("forwardAgent"),
            "export must not carry them"
        );
        assert!(!exported.contains("forwardLoginKey") && !exported.contains("forwardKeys"));
        assert!(!exported.contains("forwardSystemAgent") && !exported.contains("git-key"));
        assert!(!exported.contains("forwardGitCredentials") && !exported.contains("openAs"));
        let mut incoming = saved.clone();
        incoming.open_as = Some(crate::storage::OpenAs::Terminal);
        incoming.id = "file".into();
        incoming.tmux_session = "from-file".into();
        incoming.forward_agent = false;
        incoming.forward_keys = vec![crate::storage::ForwardKey {
            path: "from-file".into(),
            secret_ref: Some("someone-elses".into()),
        }];
        incoming.forward_login_key = true;
        incoming.kube.as_mut().unwrap().operate = false;
        let mut fresh = incoming.clone();
        fresh.id = "fresh".into();
        fresh.host = "other.example".into();
        fresh.kube.as_mut().unwrap().operate = true;
        fresh.forward_agent = true;
        fresh.forward_login_key = false;
        fresh.forward_system_agent = false;
        fresh.forward_git_credentials = true;
        let mut bundle = Bundle {
            format: Some("dachsterm.sessions".into()),
            version: 3,
            profiles: vec![incoming, fresh],
            groups: vec![],
            tunnels: vec![],
            templates: vec![],
        };
        let merges = vec![Merge {
            source_id: "file".into(),
            expected: saved.clone(),
        }];
        apply_bundle(&store, &mut bundle, &merges).unwrap();
        let profiles = store.list().unwrap().profiles;
        let merged = profiles.iter().find(|p| p.id == saved.id).unwrap();
        assert_eq!(merged.tmux_session, "mine");
        assert_eq!(merged.open_as, Some(crate::storage::OpenAs::Chat));
        assert!(
            merged.kube.as_ref().unwrap().operate,
            "a merge keeps the saved settings"
        );
        assert_eq!(merged.workspace, crate::kube::Workspace::Kubernetes);
        assert!(merged.forward_agent, "a file cannot turn it off either");
        assert_eq!(merged.forward_keys, saved.forward_keys);
        assert!(!merged.forward_login_key && !merged.forward_system_agent);
        assert!(merged.forward_git_credentials);
        let added = profiles.iter().find(|p| p.host == "other.example").unwrap();
        assert_eq!(added.tmux_session, "");
        assert_eq!(added.open_as, None);
        assert!(
            added.kube.is_none() && added.workspace.is_terminal(),
            "a file cannot set them"
        );
        assert!(!added.forward_agent, "a file cannot turn it on");
        assert!(
            added.forward_keys.is_empty(),
            "nor choose keys or stored Passphrases"
        );
        assert!(added.forward_login_key && added.forward_system_agent);
        assert!(!added.forward_git_credentials, "a file cannot turn it on");
    }
    #[test]
    fn rejects_secret_and_unknown_schema() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        assert!(
            import(
                &store,
                br#"{"version":1,"profiles":[],"groups":[],"tunnels":[],"password":"x"}"#
            )
            .is_err()
        );
        assert!(
            import(
                &store,
                br#"{"version":99,"profiles":[],"groups":[],"tunnels":[]}"#
            )
            .is_err()
        );
        assert!(store.list().unwrap().profiles.is_empty());
    }
    #[test]
    fn v2_rejects_invalid_references_duplicate_ids_and_future_versions_before_mutation() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        let mut p = crate::storage::tests::profile();
        p.id = "session".into();
        let base = Bundle {
            format: Some("dachsterm.sessions".into()),
            version: 2,
            profiles: vec![p],
            groups: vec![],
            tunnels: vec![],
            templates: vec![],
        };
        let mut invalid = vec![];
        let mut b = base.clone();
        b.profiles.push(b.profiles[0].clone());
        invalid.push(b);
        let mut b = base.clone();
        b.profiles[0].has_secret = true;
        invalid.push(b);
        let mut b = base.clone();
        b.profiles[0].group_id = Some("missing".into());
        invalid.push(b);
        let mut b = base.clone();
        b.version = 99;
        invalid.push(b);
        let mut b = base.clone();
        b.format = None;
        invalid.push(b);
        let mut b = base.clone();
        b.tunnels.push(Config {
            id: "t".into(),
            profile_id: "missing".into(),
            name: "test".into(),
            kind: "local".into(),
            port: 0,
            host: "localhost".into(),
            target_port: 22,
            auto_start: true,
        });
        invalid.push(b.clone());
        b.tunnels[0].profile_id = "session".into();
        b.tunnels.push(b.tunnels[0].clone());
        invalid.push(b);
        for b in invalid {
            assert!(import(&store, &serde_json::to_vec(&b).unwrap()).is_err());
        }
        assert!(store.list().unwrap().profiles.is_empty());
        let mut valid = base;
        valid.tunnels.push(Config {
            id: "t".into(),
            profile_id: "session".into(),
            name: "test".into(),
            kind: "local".into(),
            port: 0,
            host: "localhost".into(),
            target_port: 22,
            auto_start: true,
        });
        import(&store, &serde_json::to_vec(&valid).unwrap()).unwrap();
        assert!(!store.tunnel_configs().unwrap()[0].auto_start);
        assert_ne!(store.tunnel_configs().unwrap()[0].profile_id, "session");
    }
    fn share_bundle(edit: impl FnOnce(&mut Profile)) -> Bundle {
        let mut p = crate::storage::tests::profile();
        p.id = "share".into();
        edit(&mut p);
        Bundle {
            format: Some("dachsterm.sessions".into()),
            version: 3,
            profiles: vec![p],
            groups: vec![],
            tunnels: vec![],
            templates: vec![],
        }
    }
    /// S.9: opening `\\host\share\key` makes Windows send this PC's sign-in to that host.
    #[test]
    fn an_imported_file_cannot_point_a_session_at_a_network_share() {
        for path in [
            r"\\nas\keys\id",
            "//nas/keys/id",
            r"/\nas\keys\id",
            r"\\?\UNC\nas\id",
        ] {
            let config =
                format!("Host lab\n HostName lab.example\n User u\n IdentityFile {path}\n");
            let error = crate::session_transfer::parse(config.as_bytes(), "openssh", "utf-8");
            assert!(error.err().is_some_and(|e| e.contains("'lab'")), "{path}");
        }
        let unc = r"\\nas\share\ca.pem".to_string();
        let bundles = [
            share_bundle(|p| {
                p.auth = "key".into();
                p.key_path = unc.clone();
            }),
            share_bundle(|p| {
                p.protocol = "ftps".into();
                p.tls_ca_path = unc.clone();
            }),
            share_bundle(|p| {
                p.forward_keys = vec![crate::storage::ForwardKey {
                    path: unc.clone(),
                    secret_ref: None,
                }];
            }),
        ];
        for bundle in bundles {
            assert!(validate_bundle(&bundle).is_ok());
            assert!(validate_import(&bundle).is_err());
            let json = serde_json::to_vec(&bundle).unwrap();
            assert!(crate::session_transfer::parse(&json, "dachsterm", "utf-8").is_err());
        }
        let mut template = share_bundle(|_| {});
        template.templates = vec![crate::session_management::Template {
            id: "template".into(),
            name: "nas".into(),
            options: crate::session_management::Options {
                key_path: Some(unc.clone()),
                ..Default::default()
            },
        }];
        assert!(validate_import(&template).is_err_and(|e| e.contains("'nas'")));
    }
    #[test]
    fn local_key_paths_still_import_and_a_users_own_share_still_restores() {
        for path in [r"C:\keys\id", "C:/keys/id", "/Users/u/.ssh/id", r"keys\id"] {
            let bundle = share_bundle(|p| {
                p.auth = "key".into();
                p.key_path = path.into();
            });
            assert!(validate_import(&bundle).is_ok(), "{path}");
        }
        // A recovery snapshot holds what the user typed, so restoring it must not fail.
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        let bundle = share_bundle(|p| {
            p.auth = "key".into();
            p.key_path = r"\\nas\keys\id".into();
        });
        assert_eq!(
            import(&store, &serde_json::to_vec(&bundle).unwrap()).unwrap(),
            1
        );
    }
    #[test]
    fn v4_carries_a_proxy_without_its_password_and_older_files_cannot() {
        use crate::storage::Proxy;
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        let mut p = crate::storage::tests::profile();
        p.proxy = Some(Proxy::Socks5 {
            host: "proxy.example".into(),
            port: 1080,
            username: "user".into(),
            secret_ref: None,
        });
        let saved = store.save(p, None).unwrap();
        store.stage_secret("proxy-ref").unwrap();
        store
            .set_proxy_secret(&saved.id, Some("proxy-ref"))
            .unwrap();
        let data = export(&store).unwrap();
        let text = String::from_utf8(data.clone()).unwrap();
        assert!(text.contains("\"version\": 4") && text.contains("\"kind\": \"socks5\""));
        assert!(!text.contains("proxy-ref") && !text.contains("secretRef"));
        let other = Store::open(&dir.path().join("other")).unwrap();
        assert_eq!(import(&other, &data).unwrap(), 1);
        let imported = other.list().unwrap().profiles.remove(0);
        assert_eq!(
            imported
                .proxy
                .as_ref()
                .unwrap()
                .endpoint()
                .unwrap()
                .username,
            "user"
        );
        assert_eq!(imported.data_refs().count(), 0);
        let mut bundle: Bundle = serde_json::from_slice(&data).unwrap();
        bundle.version = 3;
        assert!(validate_bundle(&bundle).is_err_and(|e| e.contains("v4")));
        let mut older = bundle.clone();
        older.profiles[0].proxy = None;
        older.profiles[0].auth = "agent".into();
        older.profiles[0].agent_source = "pageant".into();
        assert!(validate_bundle(&older).is_err_and(|e| e.contains("v4")));
        older.profiles[0].agent_source = "system".into();
        assert!(validate_bundle(&older).is_ok());
        bundle.version = 4;
        let proxy = bundle.profiles[0].proxy.as_mut().unwrap();
        *proxy.secret_slot().unwrap() = Some("forged".into());
        assert!(
            validate_bundle(&bundle).is_err(),
            "a file cannot name a stored secret"
        );
        bundle.version = 5;
        bundle.profiles[0].proxy.as_mut().unwrap().clear_secret();
        assert!(validate_bundle(&bundle).is_err(), "a newer file");
    }
    #[test]
    fn x11_forwarding_never_travels_in_a_session_file() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("db")).unwrap();
        let mut p = crate::storage::tests::profile();
        p.forward_x11 = true;
        p.x11_display = "localhost:0.0".into();
        store.save(p, None).unwrap();
        let data = export(&store).unwrap();
        let text = String::from_utf8(data.clone()).unwrap();
        assert!(!text.contains("forwardX11") && !text.contains("x11Display"));
        let mut bundle: Bundle = serde_json::from_slice(&data).unwrap();
        bundle.profiles[0].forward_x11 = true;
        let other = Store::open(&dir.path().join("other")).unwrap();
        apply_bundle(&other, &mut bundle, &[]).unwrap();
        assert!(
            !other.list().unwrap().profiles[0].forward_x11,
            "a file cannot turn it on"
        );
    }
}

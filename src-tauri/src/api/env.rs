//! Variable scopes shared by the editor, request previews and execution.
pub(crate) mod edit;
#[cfg(test)]
mod tests;

use super::http::identity;
use super::{
    collection,
    commands::with_collection_state,
    files, registered,
    vars::{Binding, Bindings},
};
use crate::{AppState, credentials, failure::disk, storage::Result, ui_text::MessageKey as Msg};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};
use tauri::AppHandle;
use zeroize::Zeroizing;

const INVALID: Msg = files::INVALID_METADATA;
const PRIVATE: Msg = Msg::NATIVE_API_REQUEST_PRIVATE_DATA;

fn blank() -> Value {
    json!({"format":1})
}

fn optional_file(path: &Path) -> Result<Value> {
    match fs::symlink_metadata(path) {
        Ok(_) => files::read_json(path),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(blank()),
        Err(e) => Err(disk(e)),
    }
}

fn ensure_dir(path: &Path, create: bool) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() && !files::is_link(&m) => Ok(true),
        Ok(_) => Err(files::INVALID_TARGET.into()),
        Err(e) if e.kind() == ErrorKind::NotFound => {
            if create {
                fs::create_dir(path).map_err(disk)?;
            }
            Ok(create)
        }
        Err(e) => Err(disk(e)),
    }
}

pub(super) fn valid_key(name: &str) -> Result<()> {
    if name.trim() != name
        || name.is_empty()
        || name.len() > 200
        || name.starts_with('$')
        || name
            .chars()
            .any(|c| c.is_control() || matches!(c, '{' | '}' | ':'))
    {
        return Err(INVALID.into());
    }
    Ok(())
}

pub(super) fn rows(doc: &Value) -> Result<Vec<Value>> {
    let Some(raw) = doc.get("variables") else {
        return Ok(Vec::new());
    };
    let raw = raw.as_array().ok_or(INVALID)?;
    if raw.len() > 4096 {
        return Err(INVALID.into());
    }
    let mut names = HashSet::new();
    for row in raw {
        let name = row["name"].as_str().ok_or(INVALID)?;
        valid_key(name)?;
        if !names.insert(name)
            || ["secret", "enabled"]
                .iter()
                .any(|k| row.get(k).is_some_and(|v| !v.is_boolean()))
            || ["value", "description", "personal"]
                .iter()
                .any(|k| row.get(k).is_some_and(|v| !v.is_string()))
        {
            return Err(INVALID.into());
        }
    }
    Ok(raw.clone())
}

struct Scopes {
    root: PathBuf,
    id: String,
    global: PathBuf,
    private: PathBuf,
}

impl Scopes {
    fn new(root: &Path, data: &Path) -> Result<Self> {
        let (id, _) = collection::identity(root)?;
        let api = data.join("api");
        ensure_dir(&api, true)?;
        let private = api.join(&id);
        ensure_dir(&private, true)?;
        Ok(Self {
            root: root.into(),
            id,
            global: api.join("globals.json"),
            private,
        })
    }
    fn locals(&self) -> Result<Value> {
        let doc = optional_file(&self.private.join("variables.json"))?;
        if let Some(envs) = doc.get("environments") {
            for env in envs.as_object().ok_or(PRIVATE)?.values() {
                for local in env.as_object().ok_or(PRIVATE)?.values() {
                    if !local.is_object()
                        || local.get("personal").is_some_and(|v| !v.is_string())
                        || local.get("secret").is_some_and(|v| !v.is_boolean())
                    {
                        return Err(PRIVATE.into());
                    }
                }
            }
        }
        Ok(doc)
    }
    fn folder(&self, path: &str) -> Result<PathBuf> {
        let dir = files::resolve(&self.root, path)?;
        if !dir.is_dir() {
            return Err(files::INVALID_TARGET.into());
        }
        Ok(dir.join(if path.is_empty() {
            "collection.json"
        } else {
            "folder.json"
        }))
    }
    fn env_path(&self, name: &str, create: bool) -> Result<PathBuf> {
        files::validate_name(name)?;
        let dir = self.root.join("environments");
        ensure_dir(&dir, create)?;
        Ok(dir.join(format!("{name}.json")))
    }
    fn environment(&self, name: &str) -> Result<Value> {
        let doc = files::read_json(&self.env_path(name, false)?)?;
        if doc.get("name").is_some_and(|n| {
            n.as_str().is_none_or(|s| {
                let nfc = icu_normalizer::ComposingNormalizerBorrowed::new_nfc();
                nfc.normalize(s) != nfc.normalize(name)
            })
        }) || doc.get("production").is_some_and(|v| !v.is_boolean())
            || doc.get("origin").is_some_and(|v| !v.is_string())
        {
            return Err(INVALID.into());
        }
        Ok(doc)
    }
    fn credential(&self, env: &str, name: &str) -> String {
        format!("api:{}:{env}:{name}", self.id)
    }
    fn environments(&self, locals: &Value) -> Result<Vec<Value>> {
        let dir = self.root.join("environments");
        if !ensure_dir(&dir, false)? {
            return Ok(vec![]);
        }
        let mut result = Vec::new();
        for entry in fs::read_dir(dir).map_err(disk)? {
            let name = entry.map_err(disk)?.file_name();
            let Some(name) = name.to_str().and_then(|s| s.strip_suffix(".json")) else {
                continue;
            };
            if result.len() >= 256 {
                return Err(INVALID.into());
            }
            let doc = self.environment(name)?;
            // APFS can enumerate the same file with another canonical spelling.
            // The shared manifest owns the stable environment and credential name.
            #[cfg(target_os = "macos")]
            let name = doc["name"].as_str().unwrap_or(name);
            let mut entries = rows(&doc)?;
            for row in &mut entries {
                let key = row["name"].as_str().ok_or(INVALID)?.to_owned();
                let personal = &locals["environments"][name][&key];
                let obj = row.as_object_mut().ok_or(INVALID)?;
                obj.remove("personal");
                obj.remove("hasSecret");
                if obj.get("secret") == Some(&Value::Bool(true)) {
                    obj.remove("value");
                    obj.insert(
                        "hasSecret".into(),
                        json!(personal.get("secret").and_then(Value::as_bool) == Some(true)),
                    );
                } else if let Some(value) = personal["personal"].as_str() {
                    obj.insert("personal".into(), json!(value));
                }
            }
            result.push(json!({"name":name,"production":doc.get("production").unwrap_or(&Value::Bool(false)),
                               "origin":doc.get("origin").and_then(Value::as_str).unwrap_or(""),"variables":entries}));
        }
        result.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
        Ok(result)
    }
    fn snapshot(&self, path: &str) -> Result<Value> {
        let locals = self.locals()?;
        let collection = files::read_json(&self.root.join("collection.json"))?;
        let origin = collection
            .get("origin")
            .map(|v| v.as_str().ok_or(INVALID))
            .transpose()?;
        let mut snap = json!({
            "collectionVerifyTls":locals["verifyTls"].as_bool().unwrap_or(true),
            "clientCertificates":locals.get("clientCertificates").cloned().unwrap_or(json!([])),
            "environments":self.environments(&locals)?,
            "globals":rows(&optional_file(&self.global)?)?,
            "collection":rows(&collection)?,
            "collectionOrigin":origin.unwrap_or(""),
            "folder":if path.is_empty(){vec![]}else{rows(&optional_file(&self.folder(path)?)?)?}
        });
        let mut digest = Sha256::new();
        digest.update(snap.to_string());
        digest.update(locals.to_string());
        snap["revision"] = json!(format!("{:x}", digest.finalize()));
        Ok(snap)
    }
}

pub(super) fn apply_tls(
    root: &Path,
    data: &Path,
    settings: &mut super::http::model::Settings,
) -> Result<()> {
    let locals = Scopes::new(root, data)?.locals()?;
    let bindings: Vec<_> = serde_json::from_value(
        locals
            .get("clientCertificates")
            .cloned()
            .unwrap_or(json!([])),
    )
    .map_err(|_| PRIVATE)?;
    identity::validate(&bindings)?;
    settings.client_certificates = bindings;
    settings
        .verify_tls
        .get_or_insert(locals["verifyTls"].as_bool().unwrap_or(true));
    Ok(())
}

#[tauri::command]
pub(crate) async fn api_certificates_save(
    app: AppHandle,
    root: String,
    path: String,
    revision: String,
    bindings: Vec<identity::Binding>,
    verify_tls: Option<bool>,
) -> Result<()> {
    with_collection_state(app, move |state| {
        identity::validate(&bindings)?;
        let scopes = Scopes::new(&registered(&state.store, &root)?, &state.directory)?;
        if scopes.snapshot(&path)?["revision"] != revision {
            return Err(Msg::NATIVE_API_ENV_CHANGED.into());
        }
        let mut locals = scopes.locals()?;
        locals["clientCertificates"] = json!(bindings);
        if let Some(verify) = verify_tls {
            locals["verifyTls"] = json!(verify);
        }
        files::write_json(&scopes.private.join("variables.json"), &locals, true)
    })
    .await
}

#[tauri::command]
pub async fn api_variable_state(app: AppHandle, root: String, path: String) -> Result<Value> {
    with_collection_state(app, move |state| {
        Scopes::new(&super::draft::root(state, &root)?, &state.directory)?.snapshot(&path)
    })
    .await
}

#[tauri::command]
pub async fn api_variable_reveal(
    app: AppHandle,
    root: String,
    environment: String,
    name: String,
) -> Result<Option<String>> {
    with_collection_state(app, move |state| {
        let scopes = Scopes::new(&registered(&state.store, &root)?, &state.directory)?;
        valid_key(&name)?;
        let doc = scopes.environment(&environment)?;
        if !rows(&doc)?
            .iter()
            .any(|r| r["name"] == name && r["secret"] == true)
            || scopes.locals()?["environments"][&environment][&name]["secret"] != true
        {
            return Ok(None);
        }
        Ok(
            credentials::get_optional(&scopes.credential(&environment, &name))?
                .map(|s| s.to_string()),
        )
    })
    .await
}

fn extend(bindings: &mut Bindings, doc: &Value, source: &str) -> Result<()> {
    for row in rows(doc)? {
        if row["enabled"] == false {
            continue;
        }
        let name = row["name"].as_str().ok_or(INVALID)?.to_owned();
        bindings.insert(
            name,
            Binding {
                value: row["value"].as_str().unwrap_or("").into(),
                source: source.into(),
                secret: false,
            },
        );
    }
    Ok(())
}

pub(super) fn local_origin(
    root: &Path,
    data: &Path,
    environment: &str,
    request: &str,
) -> Result<bool> {
    if !request.is_empty() {
        return Ok(request == "local");
    }
    if !environment.is_empty() {
        let doc = Scopes::new(root, data)?.environment(environment)?;
        if let Some(origin) = doc["origin"].as_str().filter(|s| !s.is_empty()) {
            return Ok(origin == "local");
        }
    }
    let collection = files::read_json(&root.join("collection.json"))?;
    Ok(collection["origin"]
        .as_str()
        .is_none_or(|s| s.is_empty() || s == "local"))
}

pub(super) fn production(root: &Path, data: &Path, name: &str) -> Result<bool> {
    Ok(!name.is_empty() && Scopes::new(root, data)?.environment(name)?["production"] == true)
}

pub(super) fn runtime_secret(name: &str, value: &str) -> bool {
    // A session identifier signs a person in by itself, like a token.
    super::request::sensitive_name(name)
        || name.to_ascii_lowercase().contains("session")
        || super::request::credential_like(value)
}

pub(super) fn bindings(
    state: &AppState,
    root: &Path,
    path: &str,
    environment: &str,
) -> Result<Bindings> {
    let scopes = Scopes::new(root, &state.directory)?;
    let mut bindings = scopes.disk_bindings(path, environment)?;
    let runtime = state.api_runtime.variables.lock().map_err(|_| PRIVATE)?;
    if let Some(values) = runtime.get(&(scopes.id, environment.to_owned())) {
        for (name, value) in values {
            overlay(&mut bindings, name, value);
        }
    }
    Ok(bindings)
}

/// Puts a value extracted during this run over the variable of the same name.
/// It lives in memory only. Hiding every one of them blanked the address of any request that used
/// an extracted id, so one is hidden only where it is a credential: by its name, by its shape, or
/// because it replaces a secret variable.
fn overlay(bindings: &mut Bindings, name: &str, value: &str) {
    let secret = runtime_secret(name, value) || bindings.get(name).is_some_and(|b| b.secret);
    bindings.insert(
        name.into(),
        Binding {
            value: value.into(),
            source: "runtime".into(),
            secret,
        },
    );
}

impl Scopes {
    fn disk_bindings(&self, path: &str, environment: &str) -> Result<Bindings> {
        let mut bindings = Bindings::new();
        extend(&mut bindings, &optional_file(&self.global)?, "global")?;
        if !environment.is_empty() {
            let locals = self.locals()?;
            for row in rows(&self.environment(environment)?)? {
                if row["enabled"] == false {
                    continue;
                }
                let name = row["name"].as_str().ok_or(INVALID)?;
                let local = &locals["environments"][environment][name];
                let secret = row["secret"] == true;
                let (source, value) = if secret {
                    (
                        "environment",
                        if local["secret"] == true {
                            credentials::get_optional(&self.credential(environment, name))?
                                .map(|s| s.to_string())
                        } else {
                            None
                        },
                    )
                } else if let Some(value) = local["personal"].as_str() {
                    ("personal", Some(value.to_owned()))
                } else {
                    (
                        "environment",
                        Some(row["value"].as_str().unwrap_or("").into()),
                    )
                };
                if let Some(value) = value {
                    bindings.insert(
                        name.into(),
                        Binding {
                            value,
                            source: source.into(),
                            secret: secret || local["extracted"] == true,
                        },
                    );
                } else {
                    bindings.remove(name);
                }
            }
        }
        extend(
            &mut bindings,
            &files::read_json(&self.root.join("collection.json"))?,
            "collection",
        )?;
        if path.is_empty() {
            return Ok(bindings);
        }
        let file = files::resolve(&self.root, path)?;
        let parent = file
            .parent()
            .and_then(|p| p.strip_prefix(&self.root).ok())
            .ok_or(files::INVALID_TARGET)?;
        let mut dir = self.root.clone();
        for component in parent {
            dir.push(component);
            extend(
                &mut bindings,
                &optional_file(&dir.join("folder.json"))?,
                "folder",
            )?;
        }
        Ok(bindings)
    }
}

pub(super) type RuntimeValues = BTreeMap<(String, String), BTreeMap<String, Zeroizing<String>>>;

/// Stores an extracted value and tells whether it is now a secret.
pub(super) fn store_extracted(
    state: &AppState,
    root: &Path,
    environment: &str,
    name: &str,
    value: &str,
    scope: &str,
) -> Result<bool> {
    valid_key(name)?;
    if value.len() > 1024 * 1024 {
        return Err(INVALID.into());
    }
    let scopes = Scopes::new(root, &state.directory)?;
    if scope == "runtime" {
        let mut all = state.api_runtime.variables.lock().map_err(|_| PRIVATE)?;
        let values = all.entry((scopes.id, environment.into())).or_default();
        if values.len() >= 4096 && !values.contains_key(name) {
            return Err(INVALID.into());
        }
        values.insert(name.into(), Zeroizing::new(value.into()));
        return Ok(runtime_secret(name, value));
    }
    if !matches!(scope, "environment" | "secret") || environment.is_empty() {
        return Err(INVALID.into());
    }
    // A value kept in an environment outlives the run, so it stays hidden whatever it is called.
    edit::extracted(&scopes, environment, name, value, scope == "secret")?;
    Ok(true)
}

fn counters(path: &Path) -> Result<Value> {
    let doc = optional_file(path)?;
    if let Some(counters) = doc.get("counters")
        && !counters
            .as_object()
            .ok_or(PRIVATE)?
            .values()
            .all(Value::is_u64)
    {
        return Err(PRIVATE.into());
    }
    Ok(doc)
}

pub(super) fn sequence(private: &Path, key: &str, preview: bool) -> Result<u64> {
    if !key.is_empty() {
        valid_key(key)?;
    }
    let path = private.join("sequences.json");
    let mut data = counters(&path)?;
    let current = data["counters"]
        .get(key)
        .map(|v| v.as_u64().ok_or(PRIVATE))
        .transpose()?
        .unwrap_or(0);
    let next = current.checked_add(1).ok_or(PRIVATE)?;
    if !preview {
        data["counters"][key] = json!(next);
        files::write_json(&path, &data, true)?;
    }
    Ok(next)
}

#[tauri::command]
pub async fn api_sequence_reset(app: AppHandle, root: String, key: String) -> Result<()> {
    with_collection_state(app, move |state| {
        if !key.is_empty() {
            valid_key(&key)?;
        }
        let scopes = Scopes::new(&registered(&state.store, &root)?, &state.directory)?;
        let path = scopes.private.join("sequences.json");
        let mut data = counters(&path)?;
        data["counters"][&key] = json!(0);
        files::write_json(&path, &data, true)
    })
    .await
}

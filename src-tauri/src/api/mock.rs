//! Collection-owned mock listeners. A stopped listener drops all in-flight connections.
mod rules;
pub(in crate::api) mod server;
#[cfg(test)]
mod tests;
use super::{
    collection,
    commands::{with_collection_state, with_collections},
    env, files, registered,
};
use crate::{AppState, failure::disk, storage::Result, ui_text::MessageKey as Msg};
use rules::{Fields, Spec};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
pub(super) struct Listeners {
    active: Mutex<HashMap<(String, String), Running>>,
}
struct Running {
    status: Arc<Mutex<server::Traffic>>,
    stop: tokio::sync::oneshot::Sender<()>,
    done: tokio::sync::oneshot::Receiver<()>,
}
impl Listeners {
    pub(super) fn shutdown(&self) {
        self.active.lock().unwrap().clear();
    }
    /// Dropping an entry stops its listener, as `shutdown` does.
    pub(super) fn stop_collection(&self, root: &str) {
        self.active.lock().unwrap().retain(|key, _| key.0 != root);
    }
}

fn folder(root: &Path, create: bool) -> Result<PathBuf> {
    let dir = root.join("mocks");
    if create {
        match fs::create_dir(&dir) {
            Ok(()) => (),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => (),
            Err(e) => return Err(disk(e)),
        }
    }
    match fs::symlink_metadata(&dir) {
        Ok(meta) if meta.is_dir() && !files::is_link(&meta) => Ok(dir),
        Err(e) if !create && e.kind() == ErrorKind::NotFound => Ok(dir),
        _ => Err(files::INVALID_TARGET.into()),
    }
}
fn path(root: &Path, name: &str, create: bool) -> Result<PathBuf> {
    files::validate_name(name)?;
    let filename = format!("{name}.mock.json");
    files::validate_name(&filename)?;
    Ok(folder(root, create)?.join(filename))
}
fn load(root: &Path, name: &str) -> Result<(Value, String)> {
    let file = path(root, name, false)?;
    let bytes = files::metadata_prefix(&file)?;
    let mut doc = files::decode_json(&bytes)?;
    let spec: Spec = serde_json::from_value(doc.clone()).map_err(|_| files::INVALID_METADATA)?;
    rules::validate(&spec)?;
    files::fill_defaults(
        &mut doc,
        serde_json::to_value(spec).map_err(|_| files::INVALID_METADATA)?,
    );
    use sha2::{Digest, Sha256};
    Ok((doc, format!("{:x}", Sha256::digest(&bytes))))
}
fn name_for_tunnel(name: &str) -> String {
    name.chars().take(24).collect()
}
#[derive(Serialize)]
pub struct Document {
    name: String,
    document: Value,
    revision: String,
}
#[tauri::command]
pub async fn api_mock_list(app: AppHandle, root: String) -> Result<Vec<Value>> {
    with_collection_state(app, move |state| {
        let s = &state.store;
        let collection_dir = registered(s, &root)?;
        let dir = folder(&collection_dir, false)?;
        let entries = match fs::read_dir(dir) {
            Ok(e) => e,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(vec![]),
            Err(e) => return Err(disk(e)),
        };
        let mut names = Vec::new();
        for entry in entries {
            let entry = entry.map_err(disk)?;
            if entry.file_type().map_err(disk)?.is_file()
                && let Some(name) = entry
                    .file_name()
                    .to_str()
                    .and_then(|f| f.strip_suffix(".mock.json"))
            {
                names.push(name.to_owned());
            }
        }
        names.sort();
        let statuses: HashMap<_, _> = state.api_runtime.mocks.active.lock().unwrap()
            .iter().filter(|((r, _), _)| r == &root)
            .map(|((_, name), running)| {
                let traffic = running.status.lock().unwrap();
                (name.clone(), serde_json::json!({"port":traffic.port,"count":traffic.count}))
            }).collect();
        Ok(names.into_iter().map(|name| {
            let live = statuses.get(&name);
            match load(&collection_dir, &name) {
                Ok((spec, _)) => serde_json::json!({
                    "name": name, "live": live, "bind": spec["bind"], "port": spec["port"],
                    "protocol": spec["protocol"], "routeCount": spec["routes"].as_array().map_or(0, Vec::len)
                }),
                Err(error) => serde_json::json!({"name":name, "live":live, "error":error}),
            }
        })
            .collect())
    })
    .await
}
#[tauri::command]
pub async fn api_mock_read(app: AppHandle, root: String, name: String) -> Result<Document> {
    with_collections(app, move |s| {
        let (document, revision) = load(&registered(s, &root)?, &name)?;
        Ok(Document {
            name,
            document,
            revision,
        })
    })
    .await
}
#[tauri::command]
pub async fn api_mock_save(
    app: AppHandle,
    root: String,
    name: String,
    document: Value,
    revision: Option<String>,
    unique_name: Option<bool>,
) -> Result<Document> {
    with_collections(app, move |s| {
        let root = registered(s, &root)?;
        let spec: Spec =
            serde_json::from_value(document.clone()).map_err(|_| files::INVALID_METADATA)?;
        rules::validate(&spec)?;
        let mut public = document.clone();
        if let Some(map) = public.as_object_mut() {
            map.remove("privateKey");
        }
        if !spec.private_key.is_empty() {
            files::resolve_attachment(&root, &spec.private_key)?;
        }
        if super::request::contains_secret(&public) {
            return Err(Msg::NATIVE_API_REQUEST_SECRET.into());
        }
        let name = if revision.is_none() {
            super::names::for_create(
                &folder(&root, true)?,
                &name,
                ".mock.json",
                unique_name.unwrap_or(false),
            )?
        } else {
            name
        };
        let dest = path(&root, &name, true)?;
        if let Some(expected) = &revision
            && &load(&root, &name)?.1 != expected
        {
            return Err(Msg::NATIVE_API_COLLECTION_FILE_CONFLICT.into());
        }
        files::write_json(&dest, &document, revision.is_some())?;
        let (document, revision) = load(&root, &name)?;
        Ok(Document {
            name,
            document,
            revision,
        })
    })
    .await
}
struct Exposure {
    tunnels: Arc<crate::tunnels::Tunnels>,
    id: String,
}
impl Drop for Exposure {
    fn drop(&mut self) {
        self.tunnels.stop(&self.id);
    }
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartOptions {
    #[serde(default)]
    pub allow_lan: bool,
    #[serde(default)]
    pub allow_upstream: bool,
    #[serde(default)]
    pub environment: String,
    pub revision: Option<String>,
    pub profile_id: Option<String>,
    #[serde(default)]
    pub remote_port: u16,
}
#[tauri::command]
pub async fn api_mock_start(
    app: AppHandle,
    root: String,
    name: String,
    options: StartOptions,
) -> Result<u16> {
    let location = (root.clone(), name.clone());
    let (dir, spec, vars, remote) = with_collection_state(app.clone(), move |state| {
        let root = registered(&state.store, &root)?;
        collection::identity(&root)?;
        let (document, revision) = load(&root, &name)?;
        if options
            .revision
            .as_ref()
            .is_some_and(|expected| expected != &revision)
        {
            return Err(Msg::NATIVE_API_COLLECTION_FILE_CONFLICT.into());
        }
        let spec: Spec = serde_json::from_value(document).map_err(|_| files::INVALID_METADATA)?;
        rules::validate(&spec)?;
        if !spec.bind.is_loopback() && !options.allow_lan
            || !spec.upstream.is_empty() && !options.allow_upstream
        {
            return Err(Msg::NATIVE_API_MOCK_CONFIRM.into());
        }
        let vars = env::bindings(state, &root, "", &options.environment)?
            .into_iter()
            .filter(|(_, v)| !v.secret)
            .map(|(k, v)| (k, v.value))
            .collect::<Fields>();
        let remote = if let Some(id) = options.profile_id {
            let profile = state.store.profile(&id)?;
            let (connection, _) = crate::net_tools::link::reusable(&state.connections, &profile)
                .ok_or(Msg::NATIVE_SSH_CONNECTION_IS_NOT_READY)?;
            Some((id, connection, options.remote_port))
        } else {
            None
        };
        Ok((root, spec, vars, remote))
    })
    .await?;
    let listener = tokio::net::TcpListener::bind((spec.bind, spec.port))
        .await
        .map_err(|e| {
            if e.kind() == ErrorKind::AddrInUse {
                Msg::NATIVE_API_MOCK_PORT_IN_USE.format(&[("port", &spec.port)])
            } else {
                Msg::NATIVE_API_MOCK_BIND_FAILED.format(&[
                    ("address", &spec.bind),
                    ("port", &spec.port),
                    ("error", &e),
                ])
            }
        })?;
    let port = listener.local_addr().map_err(disk)?.port();
    let host = if spec.bind.is_unspecified() {
        if spec.bind.is_ipv4() {
            "127.0.0.1".into()
        } else {
            "::1".into()
        }
    } else {
        spec.bind.to_string()
    };
    let service = server::Service::new(dir, spec, vars, port).await?;
    let (stop, signal) = tokio::sync::oneshot::channel();
    let (finished, done) = tokio::sync::oneshot::channel();
    let state = app.state::<AppState>();
    let exposure = if let Some((profile_id, connection, remote_port)) = remote {
        let id = state
            .tunnels
            .start(
                state.connections.clone(),
                connection,
                crate::tunnels::Config {
                    id: uuid::Uuid::new_v4().to_string(),
                    name: name_for_tunnel(&location.1),
                    profile_id,
                    kind: "remote".into(),
                    port: remote_port,
                    host,
                    target_port: port,
                    auto_start: false,
                },
            )
            .await?;
        let remote_port = state
            .tunnels
            .list()
            .into_iter()
            .find(|s| s.id == id)
            .map(|s| s.port);
        service.traffic.lock().unwrap().remote_port = remote_port;
        Some(Exposure {
            tunnels: state.tunnels.clone(),
            id,
        })
    } else {
        None
    };
    {
        let mut all = state.api_runtime.mocks.active.lock().unwrap();
        if all.contains_key(&location) || all.len() >= 32 {
            return Err(Msg::NATIVE_API_MOCK_RUNNING.into());
        }
        all.insert(
            location,
            Running {
                status: service.traffic.clone(),
                stop,
                done,
            },
        );
    }
    tauri::async_runtime::spawn(async move {
        service.listen(listener, signal).await;
        drop(exposure);
        let _ = finished.send(());
    });
    Ok(port)
}
#[tauri::command]
pub async fn api_mock_stop(
    state: State<'_, AppState>,
    root: String,
    name: String,
) -> Result<Option<server::Traffic>> {
    let running = state
        .api_runtime
        .mocks
        .active
        .lock()
        .unwrap()
        .remove(&(root, name));
    if let Some(run) = running {
        let _ = run.stop.send(());
        let _ = run.done.await;
        return Ok(Some(run.status.lock().unwrap().clone()));
    }
    Ok(None)
}
#[tauri::command]
pub fn api_mock_status(
    state: State<'_, AppState>,
    root: String,
    name: String,
) -> Option<server::Traffic> {
    let traffic = state
        .api_runtime
        .mocks
        .active
        .lock()
        .unwrap()
        .get(&(root, name))
        .map(|s| s.status.clone())?;
    Some(traffic.lock().unwrap().clone())
}

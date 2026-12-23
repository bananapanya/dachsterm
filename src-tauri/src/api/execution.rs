use super::{
    collection,
    commands::{with_collection_state, with_collections},
    draft, env, extraction, files, history, http, registered, request,
    runtime::CookieSummary,
    vars,
};
use crate::{
    AppState,
    net_tools::{SourceArg, dial::Dialer},
    storage::Result,
    ui_text::MessageKey as Msg,
};
use serde::Serialize;
use serde_json::Value;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State};
use zeroize::Zeroizing;

#[tauri::command]
pub async fn api_request_read(
    app: AppHandle,
    root: String,
    path: String,
) -> Result<request::Snapshot> {
    with_collection_state(app, move |state| {
        request::read(&super::draft::root(state, &root)?, &path)
    })
    .await
}

#[tauri::command]
pub async fn api_request_save(
    app: AppHandle,
    root: String,
    path: String,
    document: Value,
    revision: String,
) -> Result<request::Save> {
    with_collections(app, move |store| {
        request::save(&registered(store, &root)?, &path, document, &revision)
    })
    .await
}

struct Context {
    root: PathBuf,
    id: String,
    private: PathBuf,
}

#[tauri::command]
pub async fn api_resolve_preview(
    app: AppHandle,
    root: String,
    path: String,
    environment: Option<String>,
    request: http::RequestInput,
    text: String,
) -> Result<vars::Preview> {
    with_collection_state(app, move |state| {
        let root = draft::root(state, &root)?;
        let (id, _) = collection::identity(&root)?;
        let bindings = env::bindings(state, &root, &path, environment.as_deref().unwrap_or(""))?;
        vars::preview(
            bindings,
            &request,
            &state.directory.join("api").join(id),
            &text,
        )
    })
    .await
}

async fn context(app: &AppHandle, root: String, path: Option<String>) -> Result<Context> {
    with_collection_state(app.clone(), move |state| {
        let root = draft::root(state, &root)?;
        let (id, _) = collection::identity(&root)?;
        if let Some(path) = path
            && !path.is_empty()
        {
            if !path.ends_with(".req.json") {
                return Err(files::INVALID_TARGET.into());
            }
            files::read_json(&files::resolve(&root, &path)?)?;
        }
        let private = state.directory.join("api").join(&id);
        Ok(Context { root, id, private })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    #[serde(flatten)]
    pub(super) response: http::Response,
    pub(super) extraction_errors: Vec<String>,
    pub(super) checks: Vec<super::checks::Verdict>,
    pub(super) sensitive: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    history_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    history_id: Option<i64>,
}
#[derive(Serialize)]
#[serde(untagged)]
pub enum SendResult {
    Exchange(Box<Outcome>),
    Token { oauth: http::oauth::TokenInfo },
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn api_send(
    app: AppHandle,
    root: String,
    path: String,
    id: String,
    request: http::RequestInput,
    secret: String,
    save_to_file: bool,
    environment: Option<String>,
    source: Option<SourceArg>,
    origin_profile: Option<String>,
) -> Result<Option<SendResult>> {
    let secret = Zeroizing::new(secret);
    let state = app.state::<AppState>();
    let mut run = state.api_runtime.start(id)?;
    let send = async {
        let context = context(&app, root.clone(), Some(path.clone())).await?;
        let jar = state.api_runtime.cookies(&context.private, &context.id);
        let destination = if save_to_file {
            let Some(file) = rfd::AsyncFileDialog::new()
                .set_title(Msg::NATIVE_API_REQUEST_SAVE_RESPONSE.text())
                .save_file()
                .await
            else {
                return Ok(None);
            };
            Some(file.path().to_owned())
        } else {
            None
        };
        let batch = request.runner_row.is_some();
        let prepare_root = root.clone();
        let prepare_path = path.clone();
        let prepare_id = context.id.clone();
        let selected = environment.unwrap_or_default();
        let prepare_env = selected.clone();
        let (mut request, secret) = with_collection_state(app.clone(), move |state| {
            let root = draft::root(state, &prepare_root)?;
            if collection::identity(&root)?.0 != prepare_id {
                return Err(files::INVALID_TARGET.into());
            }
            let mut request = request;
            env::apply_tls(&root, &state.directory, &mut request.settings)?;
            let mut bindings = env::bindings(state, &root, &prepare_path, &prepare_env)?;
            if let Some(row) = request.runner_row.take() {
                for (key, value) in row {
                    env::valid_key(&key)?;
                    bindings.insert(
                        key.clone(),
                        vars::Binding {
                            secret: super::request::sensitive_name(&key),
                            value,
                            source: "runtime".into(),
                        },
                    );
                }
            }
            vars::prepare(
                bindings,
                request,
                secret,
                &state.directory.join("api").join(prepare_id),
            )
        })
        .await?;
        let assertions = std::mem::take(&mut request.checks);
        let schemas = std::mem::take(&mut request.response_schemas);
        if assertions.len() > 256 {
            return Err(files::INVALID_METADATA.into());
        }
        let rules = std::mem::take(&mut request.extract);
        // Every secret this request sends. What is shown or kept afterwards is hidden where one of
        // them appears in it, not merely because the request used one.
        let mut known = request.masks.known(
            request
                .headers
                .iter()
                .filter(|h| {
                    h.enabled
                        && request
                            .masks
                            .header_values
                            .contains(&h.name.to_ascii_lowercase())
                })
                .map(|h| Zeroizing::new(h.value.clone()))
                .chain([secret.clone()]),
        );
        let method = if request.masks.method {
            "••••".into()
        } else {
            request.method.clone()
        };
        let history_origin = if matches!(source, Some(SourceArg::Remote { .. })) {
            // Never reopen a remote request as a local request after a profile was removed.
            Some(
                origin_profile
                    .filter(|v| uuid::Uuid::parse_str(v).is_ok())
                    .unwrap_or_else(|| "unavailable".into()),
            )
        } else {
            None
        };
        let (history_scope, history_dir) = if path.is_empty() {
            (String::new(), state.directory.join("api"))
        } else {
            (context.id.clone(), context.private.clone())
        };
        let history_store = state.store.clone();
        let link_id = match source {
            Some(SourceArg::Remote { connection_id }) => {
                let remote = state
                    .connections
                    .net
                    .dialer(&state.connections, &connection_id)?;
                request.dialer = Dialer::Remote(remote);
                Some(connection_id)
            }
            Some(SourceArg::Local) | None => None,
        };
        if request.refresh_oauth {
            let timeout = request.settings.timeout_ms.clamp(1, 600_000);
            let get = async {
                tokio::time::timeout(
                    std::time::Duration::from_millis(timeout),
                    state.api_runtime.engine.oauth_token(
                        &request,
                        &secret,
                        &jar,
                        &context.root,
                        true,
                    ),
                )
                .await
                .map_err(|_| Msg::NATIVE_API_HTTP_TIMEOUT)?
            };
            let token = match link_id {
                Some(id) => state.connections.net.while_active(&id, get).await?,
                None => get.await?,
            };
            let oauth = token.info();
            if let Some(name) = request.save_oauth_as.filter(|s| !s.is_empty()) {
                with_collection_state(app.clone(), move |state| {
                    let root = registered(&state.store, &root)?;
                    if collection::identity(&root)?.0 != context.id {
                        return Err(files::INVALID_TARGET.into());
                    }
                    env::store_extracted(state, &root, &selected, &name, &token.value, "secret")
                        .map(drop)
                })
                .await?;
            }
            return Ok(Some(SendResult::Token { oauth }));
        }
        // The same address a completed exchange records; history blanks its query values.
        let attempted_url = if request.masks.url {
            "••••".to_owned()
        } else {
            request.masks.redact(request.url.clone())
        };
        let started = std::time::Instant::now();
        let send = state.api_runtime.engine.send(
            request,
            &secret,
            &jar,
            &context.root,
            destination.as_deref(),
        );
        let response = match link_id {
            Some(id) => state.connections.net.while_active(&id, send).await,
            None => send.await,
        };
        let mut response = match response {
            Ok(response) => response,
            Err(error) => {
                if !batch {
                    let entry = history::Entry::new(
                        path,
                        history_origin,
                        method,
                        &attempted_url,
                        0,
                        started.elapsed().as_secs_f64() * 1000.0,
                    );
                    // The person needs the reason the request failed, not a history write error.
                    let _ = state
                        .api_runtime
                        .history(move || {
                            history::append(&history_store, &history_scope, &history_dir, entry)
                        })
                        .await;
                }
                return Err(error);
            }
        };
        if let Some(token) = response.issued.take() {
            known.add(token);
        }
        // Extraction runs first: a value it has just stored as a secret is hidden in the checks too.
        let (response, extraction_errors, stored) = if rules.is_empty() {
            (response, Vec::new(), Vec::new())
        } else {
            let expected = context.id.clone();
            with_collection_state(app.clone(), move |state| {
                let current = draft::root(state, &root).and_then(|dir| {
                    if collection::identity(&dir)?.0 != expected {
                        return Err(files::INVALID_TARGET.into());
                    }
                    Ok(dir)
                });
                let mut stored = Vec::new();
                let errors = extraction::apply(&rules, &response, |rule, value| {
                    let dir = current.as_ref().map_err(Clone::clone)?;
                    if env::store_extracted(state, dir, &selected, &rule.name, value, &rule.scope)?
                    {
                        stored.push(Zeroizing::new(value.to_owned()));
                    }
                    Ok(())
                });
                Ok((response, errors, stored))
            })
            .await?
        };
        stored.into_iter().for_each(|value| known.add(value));
        let (response, checks, sensitive) = if assertions.is_empty() && !known.any() {
            (response, vec![], false)
        } else {
            tokio::task::spawn_blocking(move || {
                let checks = super::checks::http_observed(
                    &assertions,
                    &response,
                    &schemas,
                    (!batch).then_some(&known),
                );
                let sensitive = super::checks::discloses(&known, &response);
                (response, checks, sensitive)
            })
            .await
            .map_err(|_| files::INVALID_METADATA)?
        };
        let history = if batch {
            Ok(None)
        } else {
            let entry = history::Entry::new(
                path,
                history_origin,
                method,
                response
                    .timeline
                    .first()
                    .map_or(&response.sent.url, |hop| &hop.url),
                response.status,
                response.elapsed_ms,
            );
            state
                .api_runtime
                .history(move || {
                    history::append(&history_store, &history_scope, &history_dir, entry)
                })
                .await
                .map(Some)
        };
        Ok(Some(SendResult::Exchange(Box::new(Outcome {
            response,
            extraction_errors,
            checks,
            sensitive,
            history_id: history.as_ref().ok().copied().flatten(),
            history_error: history.err(),
        }))))
    };
    tokio::select! {
        biased;
        _ = &mut run.stopped => Err(Msg::NATIVE_API_REQUEST_CANCELLED.into()),
        result=send => result,
    }
}

#[tauri::command]
pub async fn api_send_cancel(state: State<'_, AppState>, id: String) -> Result<()> {
    state.api_runtime.cancel(&id);
    Ok(())
}

/// A name from a response header or an address, reduced to one safe file name.
fn response_file_name(name: &str) -> String {
    let name: String = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .chars()
        .map(|c| {
            if c.is_control() || r#"<>:"|?*"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .take(120)
        .collect();
    let name = name.trim_matches([' ', '.']);
    if name.is_empty() {
        "response".into()
    } else {
        name.into()
    }
}

/// Write the body that already arrived, so saving it never sends the request again.
#[tauri::command]
pub async fn api_response_save(app: AppHandle, name: String, body_base64: String) -> Result<bool> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    // The largest response the engine keeps is 50 MiB before Base64.
    if body_base64.len() > 72 * 1024 * 1024 {
        return Err(Msg::NATIVE_API_HTTP_INVALID.into());
    }
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_title(Msg::NATIVE_API_REQUEST_SAVE_RESPONSE.text())
        .set_file_name(response_file_name(&name))
        .save_file()
        .await
    else {
        return Ok(false);
    };
    let path = file.path().to_owned();
    crate::blocking::blocking(app, move |_| {
        let bytes = STANDARD
            .decode(body_base64)
            .map_err(|_| Msg::NATIVE_API_HTTP_INVALID)?;
        crate::maintenance::atomic_write(&path, &bytes)?;
        Ok(true)
    })
    .await
}

#[tauri::command]
pub async fn api_cookies(app: AppHandle, root: String) -> Result<Vec<CookieSummary>> {
    let context = context(&app, root, None).await?;
    app.state::<AppState>()
        .api_runtime
        .cookies(&context.private, &context.id)
        .list()
        .await
}

#[tauri::command]
pub async fn api_cookies_clear(app: AppHandle, root: String) -> Result<()> {
    let context = context(&app, root, None).await?;
    app.state::<AppState>()
        .api_runtime
        .cookies(&context.private, &context.id)
        .clear()
        .await
}

async fn access_history<T: Send + 'static>(
    app: &AppHandle,
    root: String,
    work: impl FnOnce(&crate::storage::Store, &str) -> Result<T> + Send + 'static,
) -> Result<T> {
    let state = app.state::<AppState>();
    let (scope, dir) = if root.is_empty() {
        (String::new(), state.directory.join("api"))
    } else {
        let context = context(app, root, None).await?;
        (context.id, context.private)
    };
    let store = state.store.clone();
    state
        .api_runtime
        .history(move || {
            history::migrate(&store, &scope, &dir)?;
            work(&store, &scope)
        })
        .await
}

#[tauri::command]
pub async fn api_history(app: AppHandle, root: String) -> Result<Vec<history::Entry>> {
    access_history(&app, root, |store, scope| store.api_history(scope)).await
}

#[tauri::command]
pub async fn api_history_delete(app: AppHandle, root: String, id: i64) -> Result<()> {
    access_history(&app, root, move |store, scope| {
        store.delete_api_history(scope, id)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::response_file_name;

    #[test]
    fn a_suggested_response_file_name_is_one_safe_component() {
        assert_eq!(response_file_name("../../etc/pass:wd"), "pass_wd");
        assert_eq!(
            response_file_name("C:\\dir\\보고서 1.xlsx"),
            "보고서 1.xlsx"
        );
        assert_eq!(response_file_name(" . "), "response");
        assert_eq!(response_file_name(&"a".repeat(300)).len(), 120);
    }
}

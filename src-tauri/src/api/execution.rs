use super::{
    collection,
    commands::{with_collection_state, with_collections},
    env, extraction, files, history, http, registered, request,
    runtime::CookieSummary,
    vars,
};
use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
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
    with_collections(app, move |store| {
        request::read(&registered(store, &root)?, &path)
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
        let root = registered(&state.store, &root)?;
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
    let data = app.state::<AppState>().directory.clone();
    with_collections(app.clone(), move |store| {
        let root = registered(store, &root)?;
        let (id, _) = collection::identity(&root)?;
        if let Some(path) = path {
            if !path.ends_with(".req.json") {
                return Err(files::INVALID_TARGET.into());
            }
            files::read_json(&files::resolve(&root, &path)?)?;
        }
        let private = data.join("api").join(&id);
        Ok(Context { root, id, private })
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    #[serde(flatten)]
    response: http::Response,
    extraction_errors: Vec<String>,
    sensitive: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    history_error: Option<String>,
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
) -> Result<Option<Outcome>> {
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
        let prepare_root = root.clone();
        let prepare_path = path.clone();
        let prepare_id = context.id.clone();
        let selected = environment.unwrap_or_default();
        let prepare_env = selected.clone();
        let (mut request, secret) = with_collection_state(app.clone(), move |state| {
            let root = registered(&state.store, &prepare_root)?;
            if collection::identity(&root)?.0 != prepare_id {
                return Err(files::INVALID_TARGET.into());
            }
            let bindings = env::bindings(state, &root, &prepare_path, &prepare_env)?;
            vars::prepare(
                bindings,
                request,
                secret,
                &state.directory.join("api").join(prepare_id),
            )
        })
        .await?;
        let rules = std::mem::take(&mut request.extract);
        let sensitive =
            request.masks.sensitive() || !request.auth.secret.is_empty() || !rules.is_empty();
        let method = if request.masks.method {
            "••••".into()
        } else {
            request.method.clone()
        };
        let response = state
            .api_runtime
            .engine
            .send(
                request,
                &secret,
                &jar,
                &context.root,
                destination.as_deref(),
            )
            .await?;
        let (response, extraction_errors) = if rules.is_empty() {
            (response, Vec::new())
        } else {
            let expected = context.id.clone();
            with_collection_state(app.clone(), move |state| {
                let current = registered(&state.store, &root).and_then(|dir| {
                    if collection::identity(&dir)?.0 != expected {
                        return Err(files::INVALID_TARGET.into());
                    }
                    Ok(dir)
                });
                let errors = extraction::apply(&rules, &response, |rule, value| {
                    let dir = current.as_ref().map_err(Clone::clone)?;
                    env::store_extracted(state, dir, &selected, &rule.name, value, &rule.scope)
                });
                Ok((response, errors))
            })
            .await?
        };
        let entry = history::Entry::new(
            path,
            method,
            response
                .timeline
                .first()
                .map_or(&response.sent.url, |hop| &hop.url),
            response.status,
            response.elapsed_ms,
        );
        let history_error = state
            .api_runtime
            .history(move || history::append(&context.private, entry))
            .await
            .err();
        Ok(Some(Outcome {
            response,
            extraction_errors,
            sensitive,
            history_error,
        }))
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

#[tauri::command]
pub async fn api_history(app: AppHandle, root: String) -> Result<Vec<history::Entry>> {
    let context = context(&app, root, None).await?;
    app.state::<AppState>()
        .api_runtime
        .history(move || history::list(&context.private))
        .await
}

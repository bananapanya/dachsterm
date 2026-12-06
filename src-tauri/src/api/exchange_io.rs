//! Read one user-selected import source, or save the generated collection to a chosen file.
use super::{files, http::RequestInput, runtime::Cookies};
use crate::net_tools::{SourceArg, dial::Dialer};
use url::Url;
mod wsdl_source;
use crate::{
    AppState, blocking::blocking, failure::disk, storage::Result, ui_text::MessageKey as Msg,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::{fs, io::Read, path::PathBuf};
use tauri::{AppHandle, Manager};
const LIMIT: usize = 16 * 1024 * 1024;
const INVALID: Msg = Msg::NATIVE_API_EXCHANGE_SOURCE;

#[derive(serde::Serialize)]
#[serde(untagged)]
pub enum ImportSource {
    File {
        name: String,
        text: String,
    },
    Bruno {
        #[serde(rename = "brunoDirectory")]
        directory: String,
    },
}

#[tauri::command]
pub async fn api_exchange_read(
    app: AppHandle,
    path: Option<String>,
    spec_only: Option<bool>,
) -> Result<Option<ImportSource>> {
    let spec_only = spec_only.unwrap_or(false);
    let file = match path {
        Some(path) => PathBuf::from(path),
        None => {
            let dialog = rfd::AsyncFileDialog::new();
            let dialog = if spec_only {
                dialog.add_filter("OpenAPI / WSDL", &["json", "yaml", "yml", "wsdl", "xml"])
            } else {
                dialog.add_filter(
                    "OpenAPI / WSDL / Postman / Insomnia / HAR / curl",
                    &["json", "yaml", "yml", "txt", "curl", "har", "wsdl", "xml"],
                )
            };
            let Some(selected) = dialog.pick_file().await else {
                return Ok(None);
            };
            selected.path().into()
        }
    };
    blocking(app, move |_| {
        let meta = fs::symlink_metadata(&file).map_err(disk)?;
        if !spec_only
            && meta.is_dir()
            && !files::is_link(&meta)
            && file.join("bruno.json").is_file()
        {
            return Ok(Some(ImportSource::Bruno {
                directory: super::path_text(&file)?.to_owned(),
            }));
        }
        if !meta.is_file() || files::is_link(&meta) || meta.len() > LIMIT as u64 {
            return Err(INVALID.into());
        }
        Ok(Some(ImportSource::File {
            name: file
                .file_name()
                .and_then(|s| s.to_str())
                .ok_or(INVALID)?
                .into(),
            text: wsdl_source::read(&file)?,
        }))
    })
    .await
}

#[tauri::command]
pub async fn api_exchange_fetch(
    app: AppHandle,
    url: String,
    source: Option<SourceArg>,
) -> Result<String> {
    let state = app.state::<AppState>();
    let remote = match source {
        Some(SourceArg::Remote { connection_id }) => Some(connection_id),
        _ => None,
    };
    let dialer = match &remote {
        Some(id) => Dialer::Remote(state.connections.net.dialer(&state.connections, id)?),
        None => Dialer::Local,
    };
    let work = async {
        let (base, raw) = fetch(&state, &dialer, &url, true).await?;
        let mut bundle = wsdl_source::Bundle::new(raw, &base)?;
        while let Some(next) = bundle.next() {
            let (_, part) = fetch(&state, &dialer, next.url.as_str(), false).await?;
            bundle.add(part, &next)?;
        }
        Ok(bundle.finish())
    };
    if let Some(id) = remote {
        state.connections.net.while_active(&id, work).await
    } else {
        work.await
    }
}

async fn fetch(
    state: &AppState,
    dialer: &Dialer,
    url: &str,
    redirects: bool,
) -> Result<(Url, String)> {
    let mut request = RequestInput {
        method: "GET".into(),
        url: url.into(),
        dialer: dialer.clone(),
        ..Default::default()
    };
    request.settings.cookies = false;
    request.settings.follow_redirects = redirects;
    request.settings.max_response_bytes = LIMIT;
    let unused_jar = Cookies::new(state.directory.clone(), "api-import".into());
    let response = state
        .api_runtime
        .engine
        .send(request, "", &unused_jar, &state.directory, None)
        .await?;
    if !(200..300).contains(&response.status) || response.truncated {
        return Err(INVALID.into());
    }
    Ok((
        Url::parse(&response.sent.url).map_err(|_| INVALID)?,
        String::from_utf8(STANDARD.decode(response.body_base64).map_err(|_| INVALID)?)
            .map_err(|_| INVALID)?,
    ))
}

#[tauri::command]
pub async fn api_exchange_save(app: AppHandle, text: String) -> Result<bool> {
    let Some(selected) = rfd::AsyncFileDialog::new()
        .set_file_name("collection.postman_collection.json")
        .add_filter("Postman", &["json"])
        .save_file()
        .await
    else {
        return Ok(false);
    };
    blocking(app, move |_| {
        crate::maintenance::atomic_write(selected.path(), text.as_bytes())?;
        Ok(true)
    })
    .await
}

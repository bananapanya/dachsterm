//! Read one user-selected import source, or save the generated collection to a chosen file.
use super::{files, http::RequestInput, runtime::Cookies};
use crate::{
    AppState, blocking::blocking, failure::disk, storage::Result, ui_text::MessageKey as Msg,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::{fs, io::Read, path::PathBuf};
use tauri::{AppHandle, Manager};
const LIMIT: usize = 16 * 1024 * 1024;
const INVALID: Msg = Msg::NATIVE_API_EXCHANGE_SOURCE;

#[tauri::command]
pub async fn api_exchange_read(app: AppHandle, path: Option<String>) -> Result<Option<String>> {
    let file = match path {
        Some(path) => PathBuf::from(path),
        None => {
            let Some(selected) = rfd::AsyncFileDialog::new()
                .add_filter(
                    "OpenAPI / Postman / curl",
                    &["json", "yaml", "yml", "txt", "curl"],
                )
                .pick_file()
                .await
            else {
                return Ok(None);
            };
            selected.path().into()
        }
    };
    blocking(app, move |_| {
        let meta = fs::symlink_metadata(&file).map_err(disk)?;
        if !meta.is_file() || files::is_link(&meta) || meta.len() > LIMIT as u64 {
            return Err(INVALID.into());
        }
        let mut value = String::new();
        fs::File::open(file)
            .map_err(disk)?
            .take((LIMIT + 1) as u64)
            .read_to_string(&mut value)
            .map_err(|_| INVALID)?;
        if value.len() > LIMIT {
            return Err(INVALID.into());
        }
        Ok(Some(value))
    })
    .await
}

#[tauri::command]
pub async fn api_exchange_fetch(app: AppHandle, url: String) -> Result<String> {
    let state = app.state::<AppState>();
    let mut request = RequestInput {
        method: "GET".into(),
        url,
        ..Default::default()
    };
    request.settings.cookies = false;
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
    String::from_utf8(STANDARD.decode(response.body_base64).map_err(|_| INVALID)?)
        .map_err(|_| INVALID.into())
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

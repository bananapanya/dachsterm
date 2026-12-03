use crate::ui_text::MessageKey as Msg;
use crate::{AppState, ssh::Connections, storage::Result};
use serde::{Deserialize, Serialize};
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub operation: String,
    pub paths: Vec<String>,
    pub target: String,
    pub format: String,
    pub encoding: String,
    pub limit_mb: u64,
}
#[derive(Deserialize)]
struct Response {
    ok: bool,
    error: Option<String>,
}
pub async fn run(connections: &Connections, id: &str, request: Request) -> Result<()> {
    if request.paths.is_empty()
        || request.paths.len() > 1000
        || !["compress", "extract"].contains(&request.operation.as_str())
    {
        return Err(Msg::NATIVE_ARCHIVE_CHECK_YOUR_COMPRESSION_SETTINGS.into());
    }
    for path in request.paths.iter().chain(std::iter::once(&request.target)) {
        crate::sftp::path(path)?;
    }
    let command = format!(
        "python3 -c '{}'",
        include_str!("archive_helper.py").replace('\'', "'\"'\"'")
    );
    let handle = connections.handle(id)?;
    let mut channel = handle
        .channel_open_session()
        .await
        .map_err(crate::failure::remote_command)?;
    let work = async {
        channel
            .exec(true, command)
            .await
            .map_err(crate::failure::remote_command)?;
        let bytes = serde_json::to_vec(&request).map_err(crate::failure::remote_command)?;
        channel
            .data(&bytes[..])
            .await
            .map_err(crate::failure::remote_command)?;
        channel
            .eof()
            .await
            .map_err(crate::failure::remote_command)?;
        let mut output = Vec::new();
        let mut exit = None;
        while let Some(event) = channel.wait().await {
            match event {
                russh::ChannelMsg::Data { data } => {
                    output.extend_from_slice(&data);
                    if output.len() > 65536 {
                        return Err(Msg::NATIVE_ARCHIVE_COMPRESSION_RESPONSE_IS_TOO_LARGE.into());
                    }
                }
                russh::ChannelMsg::ExitStatus { exit_status } => exit = Some(exit_status),
                _ => {}
            }
        }
        let response: Response = serde_json::from_slice(&output)
            .map_err(|_| Msg::NATIVE_ARCHIVE_THE_SERVER_REQUIRES_PYTHON3.text())?;
        if exit != Some(0) || !response.ok {
            return Err(Msg::NATIVE_ARCHIVE_COMPRESSION_FAILED
                .format(&[("value1", &(response.error.unwrap_or_default()))]));
        }
        Ok(())
    };
    tokio::time::timeout(std::time::Duration::from_secs(600), work)
        .await
        .map_err(|_| Msg::NATIVE_ARCHIVE_COMPRESSION_TIMEOUT_PLEASE_CHECK_THE.text())?
}
#[tauri::command]
pub async fn archive_run(
    state: tauri::State<'_, AppState>,
    id: String,
    request: Request,
) -> Result<()> {
    run(&state.connections, &id, request).await
}

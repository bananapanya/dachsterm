//! The screens' commands: join a tab's agent to the channel before it starts, take a session out,
//! resume a stopped channel, say the user typed in a member's tab, and read what to show.
use super::{AgentChannel, ChannelState, Core, TOKEN_VARIABLE, hub};
use crate::{AppState, storage::Result, ui_text::MessageKey as Msg};
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::Arc};
use tauri::State;
use tokio::sync::watch;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Place {
    /// A shell of this PC or a WSL distribution, before its tab opens.
    #[serde(rename_all = "camelCase")]
    Local {
        target_id: String,
        folder: Option<String>,
    },
    /// A connected SSH tab, before the start line is typed.
    #[serde(rename_all = "camelCase")]
    Ssh {
        connection_id: String,
        folder: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct JoinRequest {
    tab: String,
    name: String,
    program: hub::Program,
    place: Place,
}

/// What the start line needs. No token: a shell of this PC gets it in its environment, a server
/// reads it from `token_file`, and the WSL relay inherits it from `wsl.exe`.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct JoinReply {
    member: String,
    url: String,
    /// This PC: Claude Code's config file, which names the variable instead of the token.
    claude_config: Option<String>,
    /// WSL: the app's executable, run as the relay through WSL interop.
    relay: Option<Relay>,
    /// A server: the token file from the home folder.
    token_file: Option<String>,
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Relay {
    exe: String,
    port: u16,
}

fn bad() -> String {
    Msg::NATIVE_AGENT_CHANNEL_INVALID_REQUEST.into()
}

fn checked_folder(folder: &str) -> Result<String> {
    if folder.len() > 4096 || folder.chars().any(char::is_control) {
        return Err(bad());
    }
    Ok(folder.to_owned())
}

/// The listener, opened after the member joined: a channel with no one closes it again.
async fn serve(core: &Arc<Core>) -> Result<u16> {
    core.ensure_server()
        .await
        .map_err(|_| Msg::NATIVE_AGENT_CHANNEL_SERVER_FAILED.into())
}

fn url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/mcp")
}

/// The server entry of Claude Code's `--mcp-config`. The header names the variable; Claude Code
/// puts the token in when it starts.
pub(crate) fn claude_config(port: u16) -> serde_json::Value {
    serde_json::json!({ "mcpServers": { "dachsterm": {
        "type": "http",
        "url": url(port),
        "headers": { "Authorization": format!("Bearer ${{{TOKEN_VARIABLE}}}") },
    } } })
}

async fn write_config(directory: &Path, member: &str, port: u16) -> Result<std::path::PathBuf> {
    let folder = directory.join("agent-channel");
    let path = folder.join(format!("mcp-{member}.json"));
    let body = serde_json::to_vec_pretty(&claude_config(port)).map_err(|_| bad())?;
    let write = async {
        tokio::fs::create_dir_all(&folder).await?;
        tokio::fs::write(&path, body).await
    };
    write
        .await
        .map_err(|_| Msg::NATIVE_AGENT_CHANNEL_CONFIG_FAILED.text())?;
    Ok(path)
}

#[tauri::command]
pub async fn agent_channel_join(
    state: State<'_, AppState>,
    channel: State<'_, AgentChannel>,
    request: JoinRequest,
) -> Result<JoinReply> {
    uuid::Uuid::parse_str(&request.tab).map_err(|_| bad())?;
    let core = channel.0.clone();
    let full = || Msg::NATIVE_AGENT_CHANNEL_FULL.text().to_owned();
    match request.place {
        Place::Local { target_id, folder } => {
            let target = state.locals.target(&target_id)?;
            let folder = checked_folder(folder.as_deref().unwrap_or(""))?;
            let wsl = target.kind == "wsl";
            let spec = hub::Spec {
                tab: request.tab,
                name: request.name,
                program: request.program,
                machine: if wsl {
                    target.id.clone()
                } else {
                    "local".into()
                },
                machine_label: if wsl {
                    format!("WSL {}", target.name)
                } else {
                    "this PC".into()
                },
                folder,
            };
            let (member, _token) = core.join(spec).ok_or_else(full)?;
            let reply = match serve(&core).await {
                Ok(port) => {
                    local_reply(&core, &state.directory, &member, port, wsl, request.program).await
                }
                Err(error) => Err(error),
            };
            if reply.is_err() {
                core.leave(&member);
            }
            reply
        }
        Place::Ssh {
            connection_id,
            folder,
        } => {
            join_ssh(
                &state,
                core,
                request.tab,
                request.name,
                request.program,
                connection_id,
                folder,
            )
            .await
        }
    }
}

async fn local_reply(
    core: &Core,
    directory: &Path,
    member: &str,
    port: u16,
    wsl: bool,
    program: hub::Program,
) -> Result<JoinReply> {
    let mut reply = JoinReply {
        member: member.into(),
        url: url(port),
        claude_config: None,
        relay: None,
        token_file: None,
    };
    if wsl {
        let exe =
            std::env::current_exe().map_err(|_| Msg::NATIVE_AGENT_CHANNEL_SERVER_FAILED.text())?;
        reply.relay = Some(Relay {
            exe: exe.to_string_lossy().into_owned(),
            port,
        });
    } else if program == hub::Program::Claude {
        let path = write_config(directory, member, port).await?;
        reply.claude_config = Some(path.to_string_lossy().into_owned());
        core.lock().set_local_file(member, path);
    }
    Ok(reply)
}

#[allow(clippy::too_many_arguments)]
async fn join_ssh(
    state: &AppState,
    core: Arc<Core>,
    tab: String,
    name: String,
    program: hub::Program,
    connection: String,
    folder: String,
) -> Result<JoinReply> {
    let connections = state.connections.clone();
    let control = connections.control(&connection)?;
    let profile = &control.profile;
    let spec = hub::Spec {
        tab,
        name,
        program,
        machine: format!("ssh:{connection}"),
        machine_label: format!("{} ({}@{})", profile.name, profile.username, profile.host),
        folder: checked_folder(&folder)?,
    };
    let full = || Msg::NATIVE_AGENT_CHANNEL_FULL.text().to_owned();
    let (member, token) = core.join(spec).ok_or_else(full)?;
    // The listener's task also takes out members whose connection ended.
    if let Err(error) = serve(&core).await {
        core.leave(&member);
        return Err(error);
    }
    let opened = super::remote::open(&connections, &connection, &member, &token).await;
    drop(token);
    let (port, file, incoming) = match opened {
        Ok(opened) => opened,
        Err(error) => {
            core.leave(&member);
            return Err(error);
        }
    };
    let (stop, stopped) = watch::channel(false);
    let link = hub::Link::Ssh {
        connection: connection.clone(),
        port,
        file: file.clone(),
        stop,
    };
    if !core.lock().bind(&member, link) {
        super::remote::undo(&connections, &connection, port, &file).await;
        return Err(Msg::NATIVE_AGENT_CHANNEL_INVALID_REQUEST.into());
    }
    let disconnected = control.stop.subscribe();
    super::remote::serve(core, incoming, port, stopped, disconnected);
    Ok(JoinReply {
        member,
        url: url(port),
        claude_config: None,
        relay: None,
        token_file: Some(format!("~/{file}")),
    })
}

/// The variables a waiting member's shell starts with, once. Nothing for an unknown member.
pub(crate) fn local_env(
    channel: &AgentChannel,
    member: &str,
    terminal: &str,
) -> Vec<(String, String)> {
    channel
        .0
        .lock()
        .take_token(member, terminal)
        .map(|token| vec![(TOKEN_VARIABLE.to_owned(), token.as_str().to_owned())])
        .unwrap_or_default()
}

#[tauri::command]
pub fn agent_channel_leave(channel: State<'_, AgentChannel>, member: String) -> bool {
    channel.0.leave(&member)
}

#[tauri::command]
pub fn agent_channel_resume(channel: State<'_, AgentChannel>) {
    channel.0.resume();
}

#[tauri::command]
pub fn agent_channel_input(channel: State<'_, AgentChannel>, member: String) {
    channel.0.user_input(&member);
}

#[tauri::command]
pub async fn agent_channel_state(channel: State<'_, AgentChannel>) -> Result<ChannelState> {
    let core = channel.0.clone();
    tauri::async_runtime::spawn_blocking(move || core.state())
        .await
        .map_err(|_| Msg::NATIVE_AGENT_CHANNEL_SERVER_FAILED.into())
}

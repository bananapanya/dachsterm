//! What a terminal connection tells its window.
use crate::ui_text::{MessageKey, UiText};
use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
    Replay {
        active: bool,
    },
    AuthPrompt {
        challenge: String,
        name: UiText,
        instructions: UiText,
        prompts: Vec<AuthPrompt>,
    },
    State {
        status: String,
        message: UiText,
    },
    HostKey {
        challenge: String,
        host: String,
        port: u16,
        algorithm: String,
        fingerprint: String,
    },
    Data {
        seq: u64,
        bytes: Vec<u8>,
    },
    AgentSign(crate::agent_forward::SignRequest),
    /// Also says why HTTPS Git credentials are refused (DX.12). Like the requests, it is never
    /// replayed to another window.
    AgentNotice {
        message: String,
    },
    GitCredential(crate::git_credential::CredentialRequest),
    /// A file transfer inside the terminal (CG.8). Never replayed to another window.
    Inband(crate::inband::Notice),
}
#[derive(Clone, Serialize)]
pub struct AuthPrompt {
    pub prompt: UiText,
    pub echo: bool,
}

impl Event {
    pub(crate) fn connected(route: &str) -> Self {
        Self::State {
            status: "connected".into(),
            message: UiText::with(MessageKey::SSH_CONNECTED, [("route", route.into())]),
        }
    }
    pub(crate) fn ended(result: std::result::Result<(), UiText>) -> Self {
        let (status, message) = match result {
            Ok(()) => ("closed", UiText::key(MessageKey::SSH_CLOSED)),
            Err(error) => ("error", error),
        };
        Self::State {
            status: status.into(),
            message,
        }
    }
}

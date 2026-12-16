//! What a terminal connection tells its window.
use crate::ui_text::{MessageKey, UiText};
use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};

/// Output longer than this goes to the window as raw bytes. As JSON each byte is up to four
/// characters, and a JSON message past 8KB is fetched by a request of its own, as raw bytes are;
/// a shorter one is handed over directly, which is faster.
const RAW_FROM: usize = 2048;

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
    /// The message for a window's channel. Raw output is the frame's number in eight little-endian
    /// bytes, then the bytes; `terminalFrame.ts` reads it.
    fn body(self) -> serde_json::Result<InvokeResponseBody> {
        match self {
            Self::Data { seq, bytes } if bytes.len() > RAW_FROM => {
                let mut raw = Vec::with_capacity(8 + bytes.len());
                raw.extend_from_slice(&seq.to_le_bytes());
                raw.extend_from_slice(&bytes);
                Ok(InvokeResponseBody::Raw(raw))
            }
            event => serde_json::to_string(&event).map(InvokeResponseBody::Json),
        }
    }
    /// Tells a terminal's window. The error says the window is gone.
    pub(crate) fn send(self, channel: &Channel) -> tauri::Result<()> {
        channel.send(self.body()?)
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_output_is_raw_and_the_rest_is_json() {
        let data = |n| Event::Data {
            seq: 258,
            bytes: vec![b'x'; n],
        };
        let InvokeResponseBody::Raw(raw) = data(RAW_FROM + 1).body().unwrap() else {
            panic!("long output went as JSON");
        };
        assert_eq!(raw[..8], [2, 1, 0, 0, 0, 0, 0, 0]);
        assert_eq!(raw[8..], vec![b'x'; RAW_FROM + 1]);
        let InvokeResponseBody::Json(json) = data(2).body().unwrap() else {
            panic!("short output went raw");
        };
        assert_eq!(json, r#"{"type":"data","seq":258,"bytes":[120,120]}"#);
        let state = Event::Replay { active: true }.body().unwrap();
        assert!(matches!(state, InvokeResponseBody::Json(_)));
    }
}

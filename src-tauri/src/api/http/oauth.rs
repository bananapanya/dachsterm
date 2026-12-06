use super::{
    HttpEngine, INVALID, RequestInput,
    model::{Auth, AuthKind, Body, BodyKind, Field, Grant},
    request::checked,
};
use crate::{
    api::runtime::Cookies, net_tools::dial::Dialer, ssh::Host, storage::Result,
    ui_text::MessageKey as Msg,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    path::Path,
    sync::{Arc, Mutex, Weak},
    time::{Duration, Instant},
};
use url::Url;
use zeroize::Zeroizing;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TokenInfo {
    pub expires_in: Option<u64>,
}

#[derive(Clone)]
pub(crate) struct Token {
    pub value: Zeroizing<String>,
    expires: Option<Instant>,
}
impl Token {
    pub(crate) fn info(&self) -> TokenInfo {
        TokenInfo {
            expires_in: self
                .expires
                .map(|at| at.saturating_duration_since(Instant::now()).as_secs()),
        }
    }
}
struct Entry {
    key: [u8; 32],
    source: Weak<russh::client::Handle<Host>>,
    token: Arc<tokio::sync::OnceCell<Token>>,
}
#[derive(Default)]
pub(super) struct Cache(Mutex<Vec<Entry>>);
impl Cache {
    pub(super) fn clear(&self) {
        self.0.lock().unwrap().clear();
    }
}
#[derive(Deserialize)]
struct TokenReply {
    access_token: String,
    token_type: String,
    expires_in: Option<u64>,
}

fn field(name: &str, value: &str) -> Field {
    Field {
        name: name.into(),
        value: value.into(),
        enabled: true,
        file: None,
    }
}
fn encode(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}
impl HttpEngine {
    pub(crate) async fn oauth_token(
        &self,
        input: &RequestInput,
        secret: &str,
        cookies: &Cookies,
        root: &Path,
        refresh: bool,
    ) -> Result<Token> {
        let auth = &input.auth;
        let url = checked(Url::parse(&auth.token_url).map_err(|_| INVALID)?)?;
        if !matches!(auth.kind, AuthKind::Oauth2)
            || auth.client_id.is_empty()
            || url.scheme() != "https"
                && !matches!(url.host_str(), Some("127.0.0.1" | "[::1]" | "localhost"))
        {
            return Err(INVALID.into());
        }
        let grant = if auth.grant == Grant::Password {
            "password"
        } else {
            "client_credentials"
        };
        let mut hash = Sha256::new();
        let transport = Zeroizing::new(serde_json::to_vec(&input.settings).map_err(|_| INVALID)?);
        let certificates = Zeroizing::new(
            serde_json::to_vec(&input.settings.client_certificates).map_err(|_| INVALID)?,
        );
        for bytes in [
            &transport,
            &certificates,
            root.as_os_str().as_encoded_bytes(),
            url.as_str().as_bytes(),
            grant.as_bytes(),
            auth.client_id.as_bytes(),
            auth.username.as_bytes(),
            auth.resource_password.as_bytes(),
            secret.as_bytes(),
            auth.scope.as_bytes(),
        ] {
            hash.update(bytes.len().to_le_bytes());
            hash.update(bytes);
        }
        for binding in &input.settings.client_certificates {
            hash.update(binding.password.len().to_le_bytes());
            hash.update(binding.password.as_bytes());
        }
        let key: [u8; 32] = hash.finalize().into();
        let source = match &input.dialer {
            Dialer::Remote(remote) => Arc::downgrade(remote.handle()),
            Dialer::Local => Weak::new(),
        };
        let token = {
            let mut entries = self.tokens.0.lock().unwrap();
            entries.retain(|entry| {
                !(refresh && entry.key == key && entry.source.ptr_eq(&source))
                    && entry
                        .token
                        .get()
                        .is_none_or(|t| t.expires.is_some_and(|at| at > Instant::now()))
            });
            if let Some(e) = entries
                .iter()
                .find(|e| e.key == key && e.source.ptr_eq(&source))
            {
                e.token.clone()
            } else {
                if entries.len() >= 128 {
                    entries.remove(0);
                }
                let token = Arc::new(tokio::sync::OnceCell::new());
                entries.push(Entry {
                    key,
                    source,
                    token: token.clone(),
                });
                token
            }
        };
        token
            .get_or_try_init(|| self.fetch_token(input, secret, cookies, root, url, grant))
            .await
            .cloned()
    }
    async fn fetch_token(
        &self,
        input: &RequestInput,
        secret: &str,
        cookies: &Cookies,
        root: &Path,
        url: Url,
        grant: &str,
    ) -> Result<Token> {
        let auth = &input.auth;
        let mut rows = vec![field("grant_type", grant)];
        if !auth.scope.is_empty() {
            rows.push(field("scope", &auth.scope));
        }
        if auth.grant == Grant::Password {
            rows.push(field("username", &auth.username));
            rows.push(field("password", &auth.resource_password));
        }
        if secret.is_empty() {
            rows.push(field("client_id", &auth.client_id));
        }
        let settings = super::model::Settings {
            follow_redirects: false,
            cookies: false,
            max_response_bytes: 64 * 1024,
            ..input.settings.clone()
        };
        let wire = RequestInput {
            method: "POST".into(),
            url: url.into(),
            dialer: input.dialer.clone(),
            auth: Auth {
                kind: if secret.is_empty() {
                    AuthKind::None
                } else {
                    AuthKind::Basic
                },
                username: encode(&auth.client_id),
                ..Default::default()
            },
            body: Body {
                kind: BodyKind::Form,
                rows,
                ..Default::default()
            },
            settings,
            ..Default::default()
        };
        let password = Zeroizing::new(encode(secret));
        let mut response = self.run(&wire, &password, cookies, root, None).await?;
        if !(200..300).contains(&response.status) || response.truncated {
            return Err(Msg::NATIVE_API_OAUTH_TOKEN.into());
        }
        let encoded = Zeroizing::new(std::mem::take(&mut response.body_base64));
        let bytes = Zeroizing::new(STANDARD.decode(&*encoded).map_err(|_| INVALID)?);
        let reply: TokenReply =
            serde_json::from_slice(&bytes).map_err(|_| Msg::NATIVE_API_OAUTH_TOKEN)?;
        if !reply.token_type.eq_ignore_ascii_case("bearer")
            || reply.access_token.is_empty()
            || !reply.access_token.is_ascii()
            || reply
                .access_token
                .bytes()
                .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
        {
            return Err(Msg::NATIVE_API_OAUTH_TOKEN.into());
        }
        Ok(Token {
            value: Zeroizing::new(reply.access_token),
            expires: reply
                .expires_in
                .and_then(|s| Instant::now().checked_add(Duration::from_secs(s))),
        })
    }
}

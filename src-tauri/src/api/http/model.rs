use serde::{Deserialize, Serialize};

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RequestInput {
    pub soap: Option<crate::api::soap::Options>,
    pub checks: Vec<crate::api::checks::Rule>,
    pub response_schemas: serde_json::Value,
    pub refresh_oauth: bool,
    pub save_oauth_as: Option<String>,
    pub method: String,
    pub url: String,
    pub headers: Vec<Field>,
    pub body: Body,
    pub auth: Auth,
    pub settings: Settings,
    pub variables: Vec<Field>,
    pub pre_request: Vec<Field>,
    pub extract: Vec<crate::api::extraction::Rule>,
    pub path_params: std::collections::BTreeMap<String, String>,
    #[serde(skip)]
    pub(in crate::api) runner_row: Option<std::collections::BTreeMap<String, String>>,
    #[serde(skip)]
    pub masks: crate::api::vars::Masks,
    #[serde(skip)]
    pub dialer: crate::net_tools::dial::Dialer,
}

fn enabled() -> bool {
    true
}

#[derive(Clone, Deserialize)]
pub struct Field {
    pub name: String,
    #[serde(default)]
    pub value: String,
    #[serde(default = "enabled")]
    pub enabled: bool,
    #[serde(default)]
    pub file: Option<String>,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct Body {
    #[serde(rename = "type")]
    pub kind: BodyKind,
    pub text: String,
    pub rows: Vec<Field>,
    pub file: String,
}
#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BodyKind {
    #[default]
    None,
    Text,
    Json,
    Xml,
    Form,
    Multipart,
    Binary,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Auth {
    #[serde(rename = "type")]
    pub kind: AuthKind,
    pub username: String,
    pub name: String,
    pub location: KeyLocation,
    #[serde(alias = "token", alias = "password", alias = "value")]
    pub secret: String,
    pub token_url: String,
    pub client_id: String,
    pub grant: Grant,
    pub scope: String,
    pub resource_password: String,
}
#[derive(Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Grant {
    #[default]
    ClientCredentials,
    Password,
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AuthKind {
    #[default]
    Inherit,
    None,
    Basic,
    Bearer,
    ApiKey,
    Digest,
    Oauth2,
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KeyLocation {
    #[default]
    Header,
    Query,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum HttpVersion {
    #[default]
    Auto,
    Http1,
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum ProxyKind {
    Http,
    Socks5,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct HttpProxy {
    pub kind: ProxyKind,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
}
impl Drop for HttpProxy {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.password);
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    #[serde(skip)]
    pub client_certificates: Vec<super::identity::Binding>,
    pub http_version: HttpVersion,
    pub compression: bool,
    pub proxy: Option<HttpProxy>,
    pub timeout_ms: u64,
    pub connect_timeout_ms: u64,
    pub max_redirects: usize,
    pub follow_redirects: bool,
    pub cookies: bool,
    pub max_response_bytes: usize,
    pub verify_tls: Option<bool>,
    pub ca_file: String,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            http_version: HttpVersion::Auto,
            client_certificates: Vec::new(),
            compression: true,
            proxy: None,
            timeout_ms: 30_000,
            connect_timeout_ms: 10_000,
            max_redirects: 10,
            follow_redirects: true,
            cookies: true,
            max_response_bytes: 50 * 1024 * 1024,
            verify_tls: None,
            ca_file: String::new(),
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Response {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub oauth: Option<super::oauth::TokenInfo>,
    #[serde(skip)]
    pub(crate) raw_headers: hyper::HeaderMap,
    /// The access token an OAuth 2.0 request was sent with, so a display can hide it.
    #[serde(skip)]
    pub(crate) issued: Option<zeroize::Zeroizing<String>>,
    pub status: u16,
    pub reason: String,
    pub elapsed_ms: f64,
    pub size: u64,
    pub truncated: bool,
    pub body_base64: String,
    pub decoded: bool,
    pub headers: Vec<Header>,
    pub sent: Sent,
    pub timeline: Vec<Hop>,
    pub tls_unverified: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cookie_error: Option<String>,
}
#[derive(Serialize)]
pub struct Header {
    pub name: String,
    pub value: String,
}
#[derive(Serialize)]
pub struct Sent {
    pub method: String,
    pub url: String,
    pub headers: Vec<Header>,
    pub body: String,
}
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hop {
    pub url: String,
    pub status: u16,
    pub dns_ms: Option<f64>,
    pub http_version: String,
    pub connect_ms: f64,
    pub tls_ms: f64,
    pub send_ms: f64,
    pub wait_ms: f64,
    pub download_ms: f64,
    pub reused: bool,
    pub tls_version: Option<String>,
    pub certificate: Option<String>,
}

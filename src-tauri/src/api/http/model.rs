use serde::{Deserialize, Serialize};

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RequestInput {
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
    pub masks: crate::api::vars::Masks,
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
#[serde(default)]
pub struct Auth {
    #[serde(rename = "type")]
    pub kind: AuthKind,
    pub username: String,
    pub name: String,
    pub location: KeyLocation,
    #[serde(alias = "token", alias = "password", alias = "value")]
    pub secret: String,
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
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KeyLocation {
    #[default]
    Header,
    Query,
}

#[derive(Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub timeout_ms: u64,
    pub connect_timeout_ms: u64,
    pub max_redirects: usize,
    pub follow_redirects: bool,
    pub cookies: bool,
    pub max_response_bytes: usize,
    pub verify_tls: bool,
    pub ca_file: String,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            timeout_ms: 30_000,
            connect_timeout_ms: 10_000,
            max_redirects: 10,
            follow_redirects: true,
            cookies: true,
            max_response_bytes: 50 * 1024 * 1024,
            verify_tls: true,
            ca_file: String::new(),
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Response {
    #[serde(skip)]
    pub(crate) raw_headers: hyper::HeaderMap,
    pub status: u16,
    pub reason: String,
    pub elapsed_ms: f64,
    pub size: u64,
    pub truncated: bool,
    pub body_base64: String,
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
    pub dns_ms: f64,
    pub connect_ms: f64,
    pub tls_ms: f64,
    pub send_ms: f64,
    pub wait_ms: f64,
    pub download_ms: f64,
    pub reused: bool,
    pub tls_version: Option<String>,
    pub certificate: Option<String>,
}

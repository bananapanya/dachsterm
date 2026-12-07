//! Prepare a fixed request with the same variable bindings, authentication and body encoder
//! as the normal HTTP editor. No resolved credential is returned to the WebView.
use super::{INVALID, Options, RequestHeader, Target};
use crate::{
    api::{
        collection,
        commands::with_collection_state,
        draft, env, files,
        http::{
            self,
            model::{AuthKind, BodyKind, HttpVersion},
        },
        vars,
    },
    storage::Result,
};
use http_body_util::{BodyExt, Limited};
use hyper::header::{CONTENT_LENGTH, CONTENT_TYPE, HOST};
use serde::Deserialize;
use serde_json::Value;
use tauri::AppHandle;
use zeroize::Zeroizing;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct MeasurementSource {
    root: String,
    path: String,
    #[serde(default)]
    environment: String,
    request: Value,
    #[serde(default)]
    secret: String,
}

fn check_request(input: &http::RequestInput) -> Result<()> {
    let settings = &input.settings;
    let defaults = http::model::Settings::default();
    if input.soap.is_some()
        || matches!(
            input.body.kind,
            BodyKind::Xml | BodyKind::Multipart | BodyKind::Binary
        )
        || matches!(input.auth.kind, AuthKind::Oauth2 | AuthKind::Digest)
        || settings.proxy.is_some()
        || !settings.ca_file.is_empty()
        || settings.verify_tls == Some(false)
        || settings.http_version != HttpVersion::Auto
        || settings.timeout_ms != defaults.timeout_ms
        || settings.connect_timeout_ms != defaults.connect_timeout_ms
        || settings.max_response_bytes != defaults.max_response_bytes
        || settings.max_redirects != defaults.max_redirects
    {
        return Err(crate::ui_text::MessageKey::NATIVE_API_MEASURE_SOURCE_TRANSPORT.into());
    }
    Ok(())
}

pub(super) async fn target(
    app: AppHandle,
    options: &Options,
    source: MeasurementSource,
) -> Result<Target> {
    let (root, input, secret, cookies) = with_collection_state(app, move |state| {
        let root = draft::root(state, &source.root)?;
        let (id, _) = collection::identity(&root)?;
        if !source.path.is_empty() {
            if !source.path.ends_with(".req.json") {
                return Err(files::INVALID_TARGET.into());
            }
            files::read_json(&files::resolve(&root, &source.path)?)?;
        }
        let origin = source.request["settings"]["origin"].as_str().unwrap_or("");
        if !env::local_origin(&root, &state.directory, &source.environment, origin)? {
            return Err(crate::ui_text::MessageKey::NATIVE_API_MEASURE_SOURCE_TRANSPORT.into());
        }
        let mut input: http::RequestInput =
            serde_json::from_value(source.request).map_err(|_| INVALID)?;
        env::apply_tls(&root, &state.directory, &mut input.settings)?;
        check_request(&input)?;
        let bindings = env::bindings(state, &root, &source.path, &source.environment)?;
        let private = state.directory.join("api").join(&id);
        let (input, secret) =
            vars::prepare(bindings, input, Zeroizing::new(source.secret), &private)?;
        let cookies = state.api_runtime.cookies(&private, &id);
        Ok((root, input, secret, cookies))
    })
    .await?;
    let exchange = http::Exchange::new(&input, &secret)?;
    if exchange.url.scheme() == "https"
        && exchange.url.host_str().is_some_and(|host| {
            http::identity::matching(&input.settings.client_certificates, host).is_some()
        })
    {
        return Err(crate::ui_text::MessageKey::NATIVE_API_MEASURE_SOURCE_TRANSPORT.into());
    }
    if !matches!(input.auth.kind, AuthKind::Inherit | AuthKind::None) && secret.trim().is_empty() {
        return Err(crate::ui_text::MessageKey::NATIVE_API_MEASURE_SOURCE_AUTH.into());
    }
    // User-provided framing or routing cannot silently become a client-generated header.
    let mut declared_type = false;
    for field in input.headers.iter().filter(|h| h.enabled) {
        let value = field.value.trim();
        if crate::api::request::sensitive_name(&field.name)
            && (value.is_empty()
                || value == "••••"
                || value == "***"
                || (field.name.eq_ignore_ascii_case("authorization")
                    && (value.eq_ignore_ascii_case("Bearer")
                        || value.eq_ignore_ascii_case("Basic"))))
        {
            return Err(crate::ui_text::MessageKey::NATIVE_API_MEASURE_SOURCE_AUTH.into());
        }
        if field.name.eq_ignore_ascii_case("content-type") {
            if declared_type {
                return Err(INVALID.into());
            }
            declared_type = true;
        } else {
            super::request_headers(&[RequestHeader {
                name: field.name.clone(),
                value: field.value.clone(),
            }])?;
        }
    }
    let jar = if input.settings.cookies {
        cookies.header(&exchange.url).await?
    } else {
        None
    };
    from_exchange(options, &exchange, &root, jar).await
}

pub(super) async fn from_exchange(
    options: &Options,
    exchange: &http::Exchange<'_>,
    root: &std::path::Path,
    jar: Option<String>,
) -> Result<Target> {
    let (wire, _) = exchange.build(root, jar).await?;
    let (parts, body) = wire.into_parts();
    let bytes = Limited::new(body, 16 * 1024)
        .collect()
        .await
        .map_err(|_| INVALID)?
        .to_bytes();
    let content_type = parts
        .headers
        .get(CONTENT_TYPE)
        .map(|h| h.to_str().map_err(|_| INVALID))
        .transpose()?
        .unwrap_or("");
    let mut prepared = options.clone();
    prepared.url = exchange.url.to_string();
    prepared.method = Some(exchange.method.to_string());
    prepared.body = String::from_utf8(bytes.to_vec()).map_err(|_| INVALID)?;
    prepared.content_type = content_type.to_owned();
    prepared.headers = parts
        .headers
        .iter()
        .filter(|(name, _)| *name != HOST && *name != CONTENT_LENGTH && *name != CONTENT_TYPE)
        .map(|(name, value)| {
            Ok(RequestHeader {
                name: name.to_string(),
                value: std::str::from_utf8(value.as_bytes())
                    .map_err(|_| INVALID)?
                    .to_owned(),
            })
        })
        .collect::<Result<Vec<_>>>()?;
    prepared.target()
}

//! Declarative response selectors. Only a successfully selected value reaches the variable store.
pub(super) mod json;
#[cfg(test)]
mod tests;
pub(super) mod xml;

use super::http::Response;
use crate::{storage::Result, ui_text::MessageKey as Msg};
use base64::{Engine, engine::general_purpose::STANDARD};
use hyper::header::{CONTENT_TYPE, HeaderMap, SET_COOKIE};
use serde::Deserialize;
use serde_json::Value;
use std::{borrow::Cow, cell::OnceCell};

/// The selector could not be evaluated. A valid selector with no match returns Ok(None).
#[derive(Debug)]
pub(super) struct SelectorError;

#[derive(Deserialize)]
pub(crate) struct Rule {
    pub source: String,
    pub expression: String,
    pub name: String,
    pub scope: String,
    #[serde(default = "enabled")]
    pub enabled: bool,
}
fn enabled() -> bool {
    true
}

struct Selectors<'a> {
    response: &'a Response,
    text: OnceCell<Option<String>>,
    json: OnceCell<Option<Value>>,
    xml: OnceCell<Option<xml::Document>>,
}

pub(super) fn decode(bytes: &[u8], headers: &HeaderMap) -> String {
    let charset = headers
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| {
            s.split(';').skip(1).find_map(|part| {
                let (key, value) = part.split_once('=')?;
                key.trim()
                    .eq_ignore_ascii_case("charset")
                    .then(|| value.trim().trim_matches(['"', '\'']))
            })
        });
    if let Some(enc) = charset.and_then(|s| encoding_rs::Encoding::for_label(s.as_bytes())) {
        return enc.decode(bytes).0.into_owned();
    }
    if let Some((enc, skip)) = encoding_rs::Encoding::for_bom(bytes) {
        return enc.decode(&bytes[skip..]).0.into_owned();
    }
    std::str::from_utf8(bytes)
        .map(str::to_owned)
        .unwrap_or_else(|_| encoding_rs::EUC_KR.decode(bytes).0.into_owned())
}

impl Selectors<'_> {
    fn text(&self) -> Option<&str> {
        self.text
            .get_or_init(|| {
                if self.response.truncated {
                    return None;
                }
                Some(decode(
                    &STANDARD.decode(&self.response.body_base64).ok()?,
                    &self.response.raw_headers,
                ))
            })
            .as_deref()
    }

    fn select(&self, rule: &Rule) -> Option<Cow<'_, str>> {
        let expression = rule.expression.as_str();
        if expression.len() > 8192 {
            return None;
        }
        match rule.source.as_str() {
            "jsonPath" => {
                let doc = self
                    .json
                    .get_or_init(|| serde_json::from_str(self.text()?).ok())
                    .as_ref()?;
                let v = json::first(doc, expression)?;
                Some(match v {
                    Value::String(s) => Cow::Borrowed(s),
                    v => Cow::Owned(v.to_string()),
                })
            }
            "xPath" => self
                .xml
                .get_or_init(|| xml::Document::parse(self.text()?))
                .as_ref()?
                .first(expression)
                .map(Cow::Owned),
            "header" => self
                .response
                .raw_headers
                .get(expression)?
                .to_str()
                .ok()
                .map(Cow::Borrowed),
            "cookie" => self
                .response
                .raw_headers
                .get_all(SET_COOKIE)
                .iter()
                .filter_map(|s| s.to_str().ok())
                .filter_map(|s| s.split(';').next()?.split_once('='))
                .find(|(name, _)| name.trim() == expression)
                .map(|(_, v)| Cow::Borrowed(v.trim())),
            "status" => Some(Cow::Owned(self.response.status.to_string())),
            "regex" => regex::RegexBuilder::new(expression)
                .size_limit(1024 * 1024)
                .build()
                .ok()?
                .captures(self.text()?)?
                .get(1)
                .map(|s| Cow::Borrowed(s.as_str())),
            _ => None,
        }
    }
}

pub(super) fn apply(
    rules: &[Rule],
    response: &Response,
    mut save: impl FnMut(&Rule, &str) -> Result<()>,
) -> Vec<String> {
    let selectors = Selectors {
        response,
        text: OnceCell::new(),
        json: OnceCell::new(),
        xml: OnceCell::new(),
    };
    let mut errors = Vec::new();
    for rule in rules.iter().filter(|r| r.enabled) {
        let valid = !rule.name.trim().is_empty()
            && rule.name.len() <= 256
            && !rule.name.chars().any(char::is_control)
            && matches!(rule.scope.as_str(), "runtime" | "environment");
        match valid
            .then(|| selectors.select(rule))
            .flatten()
            .filter(|v| v.len() <= 1024 * 1024)
        {
            Some(value) => {
                if let Err(e) = save(rule, &value) {
                    errors.push(e);
                }
            }
            None => errors.push(Msg::NATIVE_API_VARS_EXTRACT.format(&[("name", &rule.name)])),
        }
    }
    errors
}

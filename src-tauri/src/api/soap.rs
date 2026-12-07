use super::http::{
    RequestInput,
    model::{BodyKind, Field},
};
use crate::{storage::Result, ui_text::MessageKey as Msg};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use sha1::{Digest, Sha1};
use std::fmt::Write;
use zeroize::Zeroizing;
pub(in crate::api) const SOAP11: &str = "http://schemas.xmlsoap.org/soap/envelope/";
pub(in crate::api) const SOAP12: &str = "http://www.w3.org/2003/05/soap-envelope";
const WSS: &str =
    "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd";
const WSU: &str =
    "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd";
const PROFILE: &str =
    "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0";
const ENCODING: &str = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary";
const INVALID: Msg = Msg::NATIVE_API_SOAP_ENVELOPE;
#[cfg(test)]
mod tests;
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Options {
    version: String,
    pub action: String,
    pub headers: String,
    pub security: Security,
    pub username: String,
    pub password_variable: String,
    timestamp: bool,
}
#[derive(Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Security {
    #[default]
    None,
    Text,
    Digest,
}
fn escaped(s: &str) -> std::borrow::Cow<'_, str> {
    quick_xml::escape::escape(s)
}
fn doc(xml: &str) -> Result<roxmltree::Document<'_>> {
    roxmltree::Document::parse_with_options(
        xml,
        roxmltree::ParsingOptions {
            nodes_limit: 150_000,
            ..Default::default()
        },
    )
    .map_err(|_| INVALID.into())
}
#[derive(Debug, PartialEq)]
pub(super) struct Operation {
    pub version: &'static str,
    pub namespace: String,
    pub name: String,
}

pub(super) fn operation(xml: &str) -> Option<Operation> {
    let d = doc(xml).ok()?;
    let root = d.root_element();
    let ns = root.tag_name().namespace()?;
    if root.tag_name().name() != "Envelope" || !matches!(ns, SOAP11 | SOAP12) {
        return None;
    }
    let body = root.children().find(|n| n.has_tag_name((ns, "Body")))?;
    let operation = body.first_element_child()?.tag_name();
    Some(Operation {
        version: if ns == SOAP11 { "1.1" } else { "1.2" },
        namespace: operation.namespace().unwrap_or("").to_owned(),
        name: operation.name().to_owned(),
    })
}
pub(super) fn has_password(xml: &str) -> bool {
    if !xml.contains("Password") {
        return false;
    }
    let mut reader = quick_xml::Reader::from_str(xml);
    loop {
        match reader.read_event() {
            Ok(quick_xml::events::Event::Start(e)) if e.local_name().as_ref() == "Password" => {
                let Ok(text) = reader.read_text(e.name()) else {
                    return true;
                };
                let value = text.trim();
                if !value.is_empty()
                    && value != "?"
                    && value != "••••"
                    && !super::vars::template_only(value)
                {
                    return true;
                }
            }
            Ok(quick_xml::events::Event::Eof) | Err(_) => return false,
            _ => {}
        }
    }
}
fn insert_headers(text: &mut String, ns: &str, extra: &str) -> Result<()> {
    let parsed = doc(text)?;
    let root = parsed.root_element();
    if !root.has_tag_name((ns, "Envelope")) {
        return Err(INVALID.into());
    }
    let body = root
        .children()
        .find(|n| n.has_tag_name((ns, "Body")))
        .ok_or(INVALID)?;
    if extra.is_empty() {
        return Ok(());
    }
    let insert = if let Some(header) = root.children().find(|n| n.has_tag_name((ns, "Header"))) {
        let r = header.range();
        let raw = &text[r.clone()];
        if raw.ends_with("/>") {
            let name = raw[1..]
                .split(|c: char| c == '/' || c.is_whitespace())
                .next()
                .ok_or(INVALID)?;
            (r.end - 2..r.end, format!(">{extra}</{name}>"))
        } else {
            let pos = r.start + raw.rfind("</").ok_or(INVALID)?;
            (pos..pos, extra.into())
        }
    } else {
        let pos = body.range().start;
        (
            pos..pos,
            format!("<soap:Header xmlns:soap=\"{ns}\">{extra}</soap:Header>"),
        )
    };
    text.replace_range(insert.0, &insert.1);
    doc(text)?;
    Ok(())
}
impl Options {
    fn header(&self, password: &str) -> Result<Zeroizing<String>> {
        let mut extra = Zeroizing::new(self.headers.clone());
        if self.security == Security::None && !self.timestamp {
            return Ok(extra);
        }
        let now = jiff::Timestamp::now();
        let created = now.to_string();
        write!(
            extra,
            "<wsse:Security xmlns:wsse=\"{WSS}\" xmlns:wsu=\"{WSU}\">"
        )
        .unwrap();
        if self.timestamp {
            let expires = now
                .checked_add(std::time::Duration::from_secs(300))
                .map_err(|_| INVALID)?;
            write!(extra,"<wsu:Timestamp><wsu:Created>{created}</wsu:Created><wsu:Expires>{expires}</wsu:Expires></wsu:Timestamp>").unwrap();
        }
        if self.security != Security::None {
            if password.is_empty() || self.username.is_empty() {
                return Err(INVALID.into());
            }
            write!(
                extra,
                "<wsse:UsernameToken><wsse:Username>{}</wsse:Username>",
                escaped(&self.username)
            )
            .unwrap();
            if self.security == Security::Text {
                write!(
                    extra,
                    "<wsse:Password Type=\"{PROFILE}#PasswordText\">{}</wsse:Password>",
                    escaped(password)
                )
                .unwrap();
            } else {
                let nonce = rand::random::<[u8; 16]>();
                let digest = Sha1::new()
                    .chain_update(nonce)
                    .chain_update(created.as_bytes())
                    .chain_update(password.as_bytes())
                    .finalize();
                write!(extra,"<wsse:Password Type=\"{PROFILE}#PasswordDigest\">{}</wsse:Password><wsse:Nonce EncodingType=\"{ENCODING}\">{}</wsse:Nonce><wsu:Created>{created}</wsu:Created>",STANDARD.encode(digest),STANDARD.encode(nonce)).unwrap();
            }
            extra.push_str("</wsse:UsernameToken>");
        }
        extra.push_str("</wsse:Security>");
        Ok(extra)
    }
}
pub(super) fn apply(input: &mut RequestInput, soap: Options, password: &str) -> Result<()> {
    let ns = match soap.version.as_str() {
        "1.1" => SOAP11,
        "1.2" => SOAP12,
        _ => return Err(INVALID.into()),
    };
    if !matches!(input.body.kind, BodyKind::Xml)
        || soap.action.chars().any(|c| c == '"' || c.is_control())
    {
        return Err(INVALID.into());
    }
    insert_headers(&mut input.body.text, ns, &soap.header(password)?)?;
    if soap.security != Security::None {
        input.masks.body = true;
    }
    let action = format!("\"{}\"", soap.action);
    let mime = if ns == SOAP11 {
        "text/xml; charset=utf-8".into()
    } else {
        format!("application/soap+xml; charset=utf-8; action={action}")
    };
    input.headers.retain(|h| {
        !h.name.eq_ignore_ascii_case("soapaction") && !h.name.eq_ignore_ascii_case("content-type")
    });
    let field = |name: &str, value: String| Field {
        name: name.into(),
        value,
        enabled: true,
        file: None,
    };
    input.headers.push(field("Content-Type", mime));
    if ns == SOAP11 {
        input.headers.push(field("SOAPAction", action));
    }
    Ok(())
}

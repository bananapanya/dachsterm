use super::{Bindings, Resolved, Resolver};
use crate::{
    api::http::{RequestInput, model::Field},
    storage::Result,
    ui_text::MessageKey as Msg,
};
use std::{
    collections::{BTreeMap, HashSet},
    path::Path,
};
use zeroize::Zeroizing;

#[derive(Default)]
pub(crate) struct Masks {
    pub url: bool,
    pub body: bool,
    pub method: bool,
    pub header_values: HashSet<String>,
    pub header_names: HashSet<String>,
    secrets: Vec<Zeroizing<String>>,
}
impl Masks {
    pub fn contains_secret(&self, value: &str) -> bool {
        self.secrets.iter().any(|s| value.contains(s.as_str()))
    }
    pub fn encoded_secret(&self, value: &str) -> bool {
        if self.secrets.is_empty() || !value.contains(['%', '+']) {
            return false;
        }
        let decoded = percent_encoding::percent_decode_str(value).decode_utf8_lossy();
        self.contains_secret(&decoded)
            || value.contains('+')
                && self.contains_secret(
                    &percent_encoding::percent_decode_str(&value.replace('+', " "))
                        .decode_utf8_lossy(),
                )
    }
    pub fn sensitive(&self) -> bool {
        self.url
            || self.body
            || self.method
            || !self.secrets.is_empty()
            || !self.header_values.is_empty()
    }
    pub fn redact(&self, mut value: String) -> String {
        if self.encoded_secret(&value) {
            return "••••".into();
        }
        for secret in &self.secrets {
            value = value.replace(secret.as_str(), "••••");
        }
        value
    }
}

fn encoded(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes())
        .collect::<String>()
        .replace('+', "%20")
}

// Split around template tokens first so punctuation inside a dynamic argument is never a URL delimiter.
fn address(
    eval: &mut Resolver<'_>,
    source: &str,
    params: &BTreeMap<String, String>,
) -> Result<Resolved> {
    let mut out = Resolved::default();
    let mut at = 0;
    let mut query = false;
    while at < source.len() {
        let tail = &source[at..];
        if tail.starts_with("{{") {
            let (_, end) = super::token(source, at)?.ok_or(super::SYNTAX)?;
            let val = eval.expression(source[at + 2..end - 2].trim())?;
            out.secret |= val.secret;
            if query {
                out.append(&encoded(&val.text))?;
            } else {
                out.append(&val.text)?;
            }
            at = end;
        } else if !query && tail.starts_with("/:") && !params.is_empty() {
            let rest = &tail[2..];
            let len = rest.find(['/', '?', '#']).unwrap_or(rest.len());
            if let Some(value) = params.get(&rest[..len]) {
                let val = eval.render(value)?;
                out.secret |= val.secret;
                out.append("/")?;
                out.append(&encoded(&val.text))?;
                at += len + 2;
            } else {
                out.append("/:")?;
                at += 2;
            }
        } else {
            let c = tail.chars().next().ok_or(super::SYNTAX)?;
            if c == '?' {
                query = true;
            }
            out.append(&tail[..c.len_utf8()])?;
            at += c.len_utf8();
        }
    }
    Ok(out)
}
fn field(eval: &mut Resolver<'_>, text: &mut String) -> Result<bool> {
    if !text.contains("{{") {
        return Ok(false);
    }
    let result = eval.render(text)?;
    *text = result.text;
    Ok(result.secret)
}
fn headers(eval: &mut Resolver<'_>, rows: &mut [Field], masks: &mut Masks) -> Result<()> {
    for row in rows.iter_mut().filter(|r| r.enabled) {
        let name_private = field(eval, &mut row.name)?;
        let value_private = field(eval, &mut row.value)?;
        if name_private {
            masks.header_names.insert(row.name.to_ascii_lowercase());
        }
        if name_private || value_private {
            masks.header_values.insert(row.name.to_ascii_lowercase());
        }
    }
    Ok(())
}

pub(in crate::api) fn prepare(
    bindings: Bindings,
    mut input: RequestInput,
    secret: Zeroizing<String>,
    private: &Path,
) -> Result<(RequestInput, Zeroizing<String>)> {
    if input.extract.len() > 128 {
        return Err(Msg::NATIVE_API_VARS_LIMIT.into());
    }
    let template = RequestInput {
        variables: std::mem::take(&mut input.variables),
        pre_request: std::mem::take(&mut input.pre_request),
        body: input.body.clone(),
        ..Default::default()
    };
    let mut eval = Resolver::new(bindings, &template, private, false);
    eval.pre_request(&template.pre_request)?;
    let address = address(&mut eval, &input.url, &input.path_params)?;
    input.url = address.text;
    let masks = &mut input.masks;
    masks.url = address.secret;
    masks.method = field(&mut eval, &mut input.method)?;
    headers(&mut eval, &mut input.headers, masks)?;
    masks.body |= field(&mut eval, &mut input.body.text)?;
    masks.body |= field(&mut eval, &mut input.body.file)?;
    for row in input.body.rows.iter_mut().filter(|r| r.enabled) {
        masks.body |= field(&mut eval, &mut row.name)?;
        masks.body |= field(&mut eval, &mut row.value)?;
        if let Some(file) = &mut row.file {
            masks.body |= field(&mut eval, file)?;
        }
    }
    if field(&mut eval, &mut input.auth.name)? {
        masks
            .header_names
            .insert(input.auth.name.to_ascii_lowercase());
        masks
            .header_values
            .insert(input.auth.name.to_ascii_lowercase());
        masks.url = true;
    }
    field(&mut eval, &mut input.auth.username)?;
    // The TLS options and attachment roots remain subject to HTTP-layer validation.
    field(&mut eval, &mut input.settings.ca_file)?;
    let secret = if secret.is_empty() {
        Zeroizing::new(eval.render(&input.auth.secret)?.text)
    } else {
        secret
    };
    let mut secrets: Vec<_> = eval
        .memo
        .into_values()
        .filter(|v| v.secret && !v.text.is_empty())
        .map(|v| v.text)
        .collect();
    if !input.auth.secret.is_empty() && !secret.is_empty() {
        secrets.push(secret.to_string());
    }
    secrets.sort_unstable_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
    secrets.dedup();
    masks.secrets = secrets.into_iter().map(Zeroizing::new).collect();
    Ok((input, secret))
}

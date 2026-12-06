//! One evaluation context per request. Preview creates a separate, non-consuming context.
pub(super) mod dynamic;
#[cfg(test)]
mod tests;
mod wire;

use super::{
    env,
    http::model::{Body, BodyKind, Field, RequestInput},
};
use crate::{storage::Result, ui_text::MessageKey as Msg};
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashMap},
    path::Path,
};
pub(super) use wire::{Masks, prepare, prepare_run};
pub(super) type Sequences = std::sync::Mutex<HashMap<String, u64>>;

const SYNTAX: Msg = Msg::NATIVE_API_VARS_SYNTAX;
const LIMIT: Msg = Msg::NATIVE_API_VARS_LIMIT;
const MAX_OUTPUT: usize = 16 * 1024 * 1024;

#[derive(Clone)]
pub(super) struct Binding {
    pub value: String,
    pub source: String,
    pub secret: bool,
}
pub(super) type Bindings = BTreeMap<String, Binding>;

#[derive(Default, Clone)]
struct Resolved {
    text: String,
    secret: bool,
}
impl Resolved {
    fn append(&mut self, text: &str) -> Result<()> {
        if self.text.len().saturating_add(text.len()) > MAX_OUTPUT {
            return Err(LIMIT.into());
        }
        self.text.push_str(text);
        Ok(())
    }
}

// Returns byte offsets including the outer delimiters, respecting nested dynamic arguments.
pub(super) fn token(source: &str, from: usize) -> Result<Option<(usize, usize)>> {
    let Some(offset) = source[from..].find("{{") else {
        return Ok(None);
    };
    let start = from + offset;
    let mut level = 1;
    let mut at = start + 2;
    while let Some(i) = source[at..].find(['{', '}']) {
        at += i;
        if source[at..].starts_with("{{") {
            level += 1;
            if level > 10 {
                return Err(LIMIT.into());
            }
            at += 2;
        } else if source[at..].starts_with("}}") {
            level -= 1;
            at += 2;
            if level == 0 {
                return Ok(Some((start, at)));
            }
        } else {
            at += 1;
        }
    }
    Err(SYNTAX.into())
}

pub(super) fn template_only(value: &str) -> bool {
    let mut at = 0;
    while at < value.len() {
        let Ok(Some((start, end))) = token(value, at) else {
            return false;
        };
        if start != at || value[start + 2..end - 2].trim().is_empty() {
            return false;
        }
        at = end;
    }
    !value.is_empty()
}

struct Resolver<'a> {
    bindings: Bindings,
    memo: HashMap<String, Resolved>,
    visiting: Vec<String>,
    now: jiff::Zoned,
    private: &'a Path,
    preview: bool,
    sequences: Option<&'a Sequences>,
    preview_sequences: HashMap<String, u64>,
    body: &'a Body,
    work: usize,
    cached_bytes: usize,
}

impl<'a> Resolver<'a> {
    fn new(
        mut bindings: Bindings,
        request: &'a RequestInput,
        private: &'a Path,
        preview: bool,
    ) -> Self {
        for (rows, source) in [
            (&request.variables, "request"),
            (&request.pre_request, "preRequest"),
        ] {
            for row in rows
                .iter()
                .filter(|v| v.enabled && !v.name.trim().is_empty())
            {
                if !bindings
                    .get(&row.name)
                    .is_some_and(|v| v.source == "runtime")
                {
                    bindings.insert(
                        row.name.clone(),
                        Binding {
                            value: row.value.clone(),
                            source: source.into(),
                            secret: false,
                        },
                    );
                }
            }
        }
        Self {
            bindings,
            memo: HashMap::new(),
            visiting: Vec::new(),
            now: jiff::Zoned::now(),
            preview_sequences: HashMap::new(),
            private,
            sequences: None,
            preview,
            body: &request.body,
            work: 0,
            cached_bytes: 0,
        }
    }

    fn render(&mut self, source: &str) -> Result<Resolved> {
        let mut out = Resolved::default();
        let mut at = 0;
        while let Some((start, end)) = token(source, at)? {
            out.append(&source[at..start])?;
            let value = self.expression(source[start + 2..end - 2].trim())?;
            out.append(&value.text)?;
            out.secret |= value.secret;
            at = end;
        }
        out.append(&source[at..])?;
        Ok(out)
    }

    fn expression(&mut self, expr: &str) -> Result<Resolved> {
        self.work += 1;
        if self.work > 100_000 || self.visiting.len() >= 10 {
            return Err(LIMIT.into());
        }
        if let Some(value) = self.memo.get(expr) {
            return Ok(value.clone());
        }
        if self.visiting.iter().any(|s| s == expr) {
            return Err(Msg::NATIVE_API_VARS_CYCLE.format(&[("name", &expr)]));
        }
        if expr.is_empty() || expr.len() > 8192 {
            return Err(SYNTAX.into());
        }
        self.visiting.push(expr.into());
        let result = self.evaluate(expr);
        self.visiting.pop();
        let value = result?;
        self.cached_bytes += expr.len() + value.text.len();
        if self.cached_bytes > 64 * 1024 * 1024 {
            return Err(LIMIT.into());
        }
        self.memo.insert(expr.into(), value.clone());
        Ok(value)
    }

    fn evaluate(&mut self, expr: &str) -> Result<Resolved> {
        if expr.starts_with('$') {
            let words = dynamic::words(expr)?;
            let (name, mut args) = words.split_first().ok_or(SYNTAX)?;
            if args.last().is_some_and(|s| {
                expr.ends_with(s)
                    && s.strip_prefix('#')
                        .is_some_and(|n| n.parse::<u32>().is_ok())
            }) {
                args = &args[..args.len() - 1];
            }
            if name == "$body" && args.is_empty() {
                return self.resolved_body();
            }
            let args: Vec<_> = args.iter().map(|s| self.render(s)).collect::<Result<_>>()?;
            let secret = args.iter().any(|arg| arg.secret);
            // Sequence names are written to the local counter file.
            if name == "$seq" && secret {
                return Err(SYNTAX.into());
            }
            let words: Vec<&str> = args.iter().map(|arg| arg.text.as_str()).collect();
            let text = dynamic::value(name, &words, &self.now, |key| {
                if let Some(sequences) = self.sequences {
                    let mut values = sequences.lock().unwrap();
                    if values.len() >= 4096 && !values.contains_key(key) {
                        return Err(LIMIT.into());
                    }
                    let next = values.entry(key.to_owned()).or_default();
                    *next = next.checked_add(1).ok_or(LIMIT)?;
                    return Ok(*next);
                }
                if !self.preview {
                    return env::sequence(self.private, key, false);
                }
                let next = match self.preview_sequences.get(key) {
                    Some(last) => last.checked_add(1).ok_or(LIMIT)?,
                    None => env::sequence(self.private, key, true)?,
                };
                self.preview_sequences.insert(key.to_owned(), next);
                Ok(next)
            })?;
            return Ok(Resolved { text, secret });
        }
        let binding = self
            .bindings
            .get(expr)
            .ok_or_else(|| Msg::NATIVE_API_VARS_UNDEFINED.format(&[("name", &expr)]))?;
        let value = binding.value.clone();
        // Extracted data and credentials are opaque. Braces received from a server are never executed.
        if binding.secret || binding.source == "runtime" {
            return Ok(Resolved {
                text: value,
                secret: binding.secret,
            });
        }
        let mut rendered = self.render(&value)?;
        rendered.secret |= super::request::credential_field(expr);
        Ok(rendered)
    }

    fn resolved_body(&mut self) -> Result<Resolved> {
        match self.body.kind {
            BodyKind::None => Ok(Resolved::default()),
            BodyKind::Json => {
                let mut value = self.render(&self.body.text)?;
                value.secret |= serde_json::from_str(&value.text).map_or_else(
                    |_| super::request::sensitive_name(&value.text),
                    |json| super::request::contains_secret(&json),
                );
                Ok(value)
            }
            BodyKind::Xml | BodyKind::Text => self.render(&self.body.text),
            BodyKind::Form => {
                let mut form = url::form_urlencoded::Serializer::new(String::new());
                let mut secret = false;
                for row in self.body.rows.iter().filter(|r| r.enabled) {
                    let name = self.render(&row.name)?;
                    let value = self.render(&row.value)?;
                    secret |=
                        name.secret || value.secret || super::request::credential_field(&name.text);
                    form.append_pair(&name.text, &value.text);
                }
                let text = form.finish();
                if text.len() > MAX_OUTPUT {
                    return Err(LIMIT.into());
                }
                Ok(Resolved { text, secret })
            }
            BodyKind::Binary | BodyKind::Multipart => Err(SYNTAX.into()),
        }
    }

    fn pre_request(&mut self, rows: &[Field]) -> Result<()> {
        for row in rows
            .iter()
            .filter(|r| r.enabled && !r.name.trim().is_empty())
        {
            self.expression(&row.name)?;
        }
        Ok(())
    }
}

pub(in crate::api) fn message(
    bindings: Bindings,
    private: &Path,
    values: &mut serde_json::Value,
    input: &RequestInput,
) -> Result<bool> {
    fn apply(eval: &mut Resolver<'_>, v: &mut serde_json::Value, depth: usize) -> Result<bool> {
        if depth > 16 {
            return Err(LIMIT.into());
        }
        let mut secret = false;
        match v {
            serde_json::Value::String(text) => {
                let result = eval.render(text)?;
                *text = result.text;
                secret = result.secret;
            }
            serde_json::Value::Array(items) => {
                for item in items {
                    secret |= apply(eval, item, depth + 1)?;
                }
            }
            serde_json::Value::Object(items) => {
                for item in items.values_mut() {
                    secret |= apply(eval, item, depth + 1)?;
                }
            }
            _ => {}
        }
        Ok(secret)
    }
    let mut eval = Resolver::new(bindings, input, private, false);
    eval.pre_request(&input.pre_request)?;
    apply(&mut eval, values, 0)
}

#[derive(Serialize)]
pub struct Preview {
    tokens: Vec<PreviewToken>,
    names: Vec<String>,
}

#[derive(Serialize)]
struct PreviewToken {
    start: usize,
    end: usize,
    expression: String,
    source: String,
    value: String,
    error: Option<String>,
}

pub(super) fn preview(
    bindings: Bindings,
    request: &RequestInput,
    private: &Path,
    text: &str,
) -> Result<Preview> {
    if text.len() > MAX_OUTPUT {
        return Err(LIMIT.into());
    }
    let mut eval = Resolver::new(bindings, request, private, true);
    let mut tokens = Vec::new();
    let mut at = 0;
    let mut utf16 = 0;
    while let Some(delta) = text[at..].find("{{") {
        let start = at + delta;
        utf16 += text[at..start].encode_utf16().count();
        let span = token(text, start);
        let end = span
            .as_ref()
            .ok()
            .and_then(|t| *t)
            .map_or(text.len(), |(_, end)| end);
        let expression = text[start + 2..if span.is_ok() { end - 2 } else { end }].trim();
        let value = span.and_then(|_| eval.expression(expression));
        let len = text[start..end].encode_utf16().count();
        let source = if expression.starts_with('$') {
            "dynamic"
        } else {
            eval.bindings
                .get(expression)
                .map_or("", |b| b.source.as_str())
        };
        tokens.push(PreviewToken {
            start: utf16,
            end: utf16 + len,
            expression: expression.into(),
            source: source.into(),
            value: value.as_ref().ok().map_or_else(String::new, |v| {
                if v.secret {
                    "••••".into()
                } else {
                    v.text.chars().take(1024).collect()
                }
            }),
            error: value.err(),
        });
        if tokens.len() > 4096 {
            return Err(LIMIT.into());
        }
        at = end;
        utf16 += len;
    }
    Ok(Preview {
        names: eval.bindings.into_keys().collect(),
        tokens,
    })
}

//! Shared redaction and URL construction for format adapters. Preserve a reference
//! to a secret, but never copy its literal from the source document.
use super::*;
use regex::Regex;
use std::sync::LazyLock;

pub(super) fn private(name: &str) -> bool {
    request::sensitive_name(name)
        || matches!(
            name.to_ascii_lowercase().replace(['-', '_'], "").as_str(),
            "privatekey" | "passphrase"
        )
}

pub(super) fn attachment(raw: &str) -> Option<&str> {
    let mut parts = raw.split('/');
    let first = parts.next()?;
    if files::reserved_root_name(first) && first != "data" {
        return None;
    }
    if files::validate_name(first).is_err() || parts.any(|p| files::validate_name(p).is_err()) {
        return None;
    }
    Some(raw)
}

fn reference(value: &str) -> bool {
    let v = value.trim();
    let v = v
        .strip_prefix("Bearer ")
        .or_else(|| v.strip_prefix("Basic "))
        .unwrap_or(v);
    crate::api::vars::template_only(v)
}

pub(super) fn exclude(value: &str, report: &mut Report, loc: &str) {
    report.warn("secret", loc);
    let v = value.trim();
    if !v.is_empty() && !reference(v) {
        report.excluded_values.insert(v.into());
        if let Some((scheme, token)) = v.split_once(' ')
            && (scheme.eq_ignore_ascii_case("Basic") || scheme.eq_ignore_ascii_case("Bearer"))
            && !token.is_empty()
        {
            report.excluded_values.insert(token.into());
        }
    }
}

/// A declared credential can also appear in a script, description or example under
/// an unrelated name. Strip those repeated copies before writing or reporting names.
pub(super) struct Sanitize {
    pattern: Option<regex::Regex>,
    short: std::collections::BTreeSet<String>,
}
impl Sanitize {
    pub(super) fn new(report: &mut Report) -> Result<Option<Self>> {
        let mut words: Vec<_> = std::mem::take(&mut report.excluded_values)
            .into_iter()
            .collect();
        if words.is_empty() {
            return Ok(None);
        }
        words.sort_by_key(|w| std::cmp::Reverse(w.len()));
        let (short, long): (Vec<_>, Vec<_>) =
            words.into_iter().partition(|w| w.chars().count() < 4);
        let pattern = long
            .iter()
            .map(|w| regex::escape(w))
            .collect::<Vec<_>>()
            .join("|");
        let pattern = if pattern.is_empty() {
            None
        } else {
            Some(regex::Regex::new(&pattern).map_err(|_| LIMIT)?)
        };
        let mask = Self {
            pattern,
            short: short.into_iter().collect(),
        };
        for issue in &mut report.issues {
            mask.text(&mut issue.location);
        }
        Ok(Some(mask))
    }
    fn text(&self, s: &mut String) {
        if self.short.contains(s) {
            *s = "••••".into();
        } else if let Some(p) = &self.pattern
            && p.is_match(s)
        {
            *s = transform(
                s,
                |part| p.replace_all(part, "••••").into_owned(),
                str::to_owned,
            );
        }
    }
    pub(super) fn document(&self, v: &mut Value) {
        match v {
            Value::String(s) => self.text(s),
            Value::Array(list) => {
                for v in list {
                    self.document(v);
                }
            }
            Value::Object(obj) => {
                for (key, v) in obj {
                    if !matches!(
                        key.as_str(),
                        "type" | "method" | "scope" | "source" | "location"
                    ) {
                        self.document(v);
                    }
                }
            }
            _ => (),
        }
    }
    pub(super) fn nodes(&self, nodes: &mut [Node]) {
        for node in nodes {
            self.document(&mut node.meta);
            if let Some(children) = &mut node.children {
                self.nodes(children);
            }
        }
    }
}

pub(super) fn field(
    name: &str,
    value: &str,
    force: bool,
    report: &mut Report,
    loc: &str,
) -> String {
    if (!private(name) && !force) || value.is_empty() || reference(value) {
        return value.into();
    }
    exclude(value, report, loc);
    String::new()
}

pub(super) fn json(value: &mut Value, report: &mut Report, loc: &str) {
    match value {
        Value::Object(obj) => {
            for (key, v) in obj {
                if private(key) && !v.is_null() && !v.as_str().is_some_and(reference) {
                    if let Some(literal) = v.as_str() {
                        exclude(literal, report, loc);
                    }
                    *v = Value::String(String::new());
                    report.warn("secret", loc);
                } else {
                    json(v, report, loc);
                }
            }
        }
        Value::Array(a) => {
            for v in a {
                json(v, report, loc)
            }
        }
        _ => (),
    }
}

pub(super) fn raw_body(text: &str, report: &mut Report, loc: &str) -> String {
    if crate::api::soap::has_password(text) {
        report.warn("secret", loc);
        return String::new();
    }
    if let Ok(mut data) = serde_json::from_str::<Value>(text) {
        let mut local = Report::default();
        json(&mut data, &mut local, loc);
        if !local.issues.is_empty() {
            report.excluded_values.append(&mut local.excluded_values);
            report.warn("secret", loc);
            return serde_json::to_string_pretty(&data).expect("JSON value");
        }
    }
    text.to_owned()
}

fn encode(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

fn transform(
    value: &str,
    literal: impl Fn(&str) -> String,
    template: impl Fn(&str) -> String,
) -> String {
    let mut text = String::new();
    let mut start = 0;
    while let Ok(Some((left, right))) = crate::api::vars::token(value, start) {
        text.push_str(&literal(&value[start..left]));
        text.push_str(&template(&value[left..right]));
        start = right;
    }
    text.push_str(&literal(&value[start..]));
    text
}

/// Delimiters inside template arguments belong to the resolver, not the URL.
pub(super) fn split_url(raw: &str) -> (&str, &str, Option<&str>) {
    let delimiters = transform(raw, str::to_owned, |s| " ".repeat(s.len()));
    let hash = delimiters.find('#').unwrap_or(raw.len());
    let q = delimiters[..hash].find('?').unwrap_or(hash);
    (
        &raw[..q],
        if q < hash { &raw[q + 1..hash] } else { "" },
        raw.get(hash + 1..),
    )
}

pub(super) fn encoded_templates(s: &str) -> String {
    transform(s, str::to_owned, encode)
}

pub(super) fn query_string(params: &[Value]) -> String {
    let part = |s| transform(s, encode, str::to_owned);
    params
        .iter()
        .filter(|r| r["enabled"] != false)
        .map(|r| format!("{}={}", part(string(r, "name")), part(string(r, "value"))))
        .collect::<Vec<_>>()
        .join("&")
}

pub(super) fn address(
    raw: &str,
    params: Option<&[Value]>,
    custom: &str,
    report: &mut Report,
    loc: &str,
) -> String {
    let (base, query, fragment) = split_url(raw);
    let mut url = base.to_owned();
    if let Some((scheme, rest)) = base.split_once("://") {
        let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
        if let Some((_, host)) = authority.rsplit_once('@') {
            report.warn("secret", loc);
            url = format!("{scheme}://{host}");
            if !path.is_empty() {
                url.push('/');
                url.push_str(path);
            }
        }
    }
    let query = if let Some(rows) = params {
        query_string(rows)
    } else {
        let rows: Vec<_> = url::form_urlencoded::parse(encoded_templates(query).as_bytes())
            .map(|(name, value)| {
                let safe = field(
                    &name,
                    &value,
                    !custom.is_empty() && name.eq_ignore_ascii_case(custom),
                    report,
                    loc,
                );
                json!({"name":name,"value":safe})
            })
            .collect();
        query_string(&rows)
    };
    if !query.is_empty() {
        url.push('?');
        url.push_str(&query);
    }
    if let Some(fragment) = fragment {
        url.push('#');
        url.push_str(fragment);
    }
    url
}

static ASSIGN_SECRET: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)(?:(?:['"]?(?:password|passwd|secret|api[_-]?key|token|authorization|private[_-]?key|passphrase)['"]?)\s*[:=,]\s*)['"][^'"\r\n]*['"]"#).unwrap()
});

pub(super) fn script(text: &str, report: &mut Report, location: &str) -> String {
    let safe = ASSIGN_SECRET.replace_all(text, "[redacted]");
    if safe != text {
        report.warn("secret", location);
    }
    format!("\n\n~~~~javascript\n{safe}\n~~~~")
}

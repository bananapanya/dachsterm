//! Match rules against the original response. Interactive views receive bounded, masked observations.
mod result;
use super::{
    extraction::{json, xml},
    http::Response,
    vars::Masks,
};
use base64::{Engine, engine::general_purpose::STANDARD};
pub(crate) use result::Verdict;
use result::{Observed, private_text};
use serde::Deserialize;
use serde_json::Value;
use std::{borrow::Cow, cell::OnceCell};

#[derive(Clone, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Rule {
    pub label: String,
    pub target: String,
    pub selector: String,
    pub op: String,
    pub expected: String,
    #[serde(skip)]
    pub(super) private_expected: bool,
}

struct Body<'a> {
    text: Option<Cow<'a, str>>,
    json: OnceCell<Option<Value>>,
    xml: OnceCell<Option<xml::Document>>,
}
impl<'a> Body<'a> {
    fn new(text: Option<Cow<'a, str>>) -> Self {
        Self {
            text,
            json: OnceCell::new(),
            xml: OnceCell::new(),
        }
    }
    fn json(&self) -> Option<&Value> {
        self.json
            .get_or_init(|| serde_json::from_str(self.text.as_deref()?).ok())
            .as_ref()
    }
    fn observe(&self, r: &Rule) -> Observed {
        match r.target.as_str() {
            "body" => self
                .text
                .as_deref()
                .map_or(Observed::State("unavailable"), |s| {
                    Observed::Value(s.to_owned())
                }),
            "jsonPath" => self.json().map_or(Observed::State("unavailable"), |doc| {
                json::lookup(doc, &r.selector).map_or(Observed::State("unavailable"), |found| {
                    found.map(value_text).into()
                })
            }),
            "xPath" => self
                .xml
                .get_or_init(|| xml::Document::parse(self.text.as_deref()?))
                .as_ref()
                .map_or(Observed::State("unavailable"), |doc| {
                    doc.lookup(&r.selector)
                        .map_or(Observed::State("unavailable"), Into::into)
                }),
            _ => Observed::State("unavailable"),
        }
    }
}
fn value_text(v: &Value) -> String {
    v.as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| v.to_string())
}
fn matches(rule: &Rule, value: Option<&str>) -> bool {
    if rule.op == "exists" {
        return value.is_some();
    }
    if rule.op == "missing" {
        return value.is_none();
    }
    let Some(actual) = value else { return false };
    let expected = &rule.expected;
    match rule.op.as_str() {
        "eq" => actual == expected,
        "ne" => actual != expected,
        "contains" => actual.contains(expected),
        "regex" => regex::RegexBuilder::new(expected)
            .size_limit(512 * 1024)
            .build()
            .is_ok_and(|r| r.is_match(actual)),
        "gt" | "gte" | "lt" | "lte" => actual
            .parse::<f64>()
            .ok()
            .zip(expected.parse::<f64>().ok())
            .is_some_and(|(a, b)| match rule.op.as_str() {
                "gt" => a > b,
                "gte" => a >= b,
                "lt" => a < b,
                _ => a <= b,
            }),
        "range" => expected
            .split_once("..")
            .and_then(|(l, h)| {
                Some((
                    l.trim().parse::<f64>().ok()?,
                    actual.parse::<f64>().ok()?,
                    h.trim().parse::<f64>().ok()?,
                ))
            })
            .is_some_and(|(l, v, h)| l <= v && v <= h),
        "lengthGt" => actual
            .parse::<usize>()
            .ok()
            .zip(expected.parse::<usize>().ok())
            .is_some_and(|(l, n)| l > n),
        _ => false,
    }
}

fn verdict(r: &Rule, value: Observed, private: Option<bool>) -> Verdict {
    let observed = match value {
        Observed::Value(s) if r.op == "lengthGt" => {
            let n = match serde_json::from_str::<Value>(&s) {
                Ok(Value::Array(items)) => items.len(),
                Ok(Value::Object(fields)) => fields.len(),
                _ => s.chars().count(),
            };
            Observed::Value(n.to_string())
        }
        other => other,
    };
    let passed = match &observed {
        Observed::State(state) => *state == "schemaValid",
        Observed::Missing => matches(r, None),
        Observed::Value(value) => matches(r, Some(value)),
    };
    Verdict::rule(r, passed, &observed, private)
}

fn body_text(response: &Response) -> Option<String> {
    (!response.truncated)
        .then(|| STANDARD.decode(&response.body_base64).ok())
        .flatten()
        .map(|bytes| super::extraction::decode(&bytes, &response.raw_headers))
}

/// Whether what came back holds a secret this request used or a value it has just stored as one.
/// A response cut short cannot be read through, so it counts as holding one.
pub(super) fn discloses(known: &Masks, response: &Response) -> bool {
    known.any()
        && (response.truncated
            || response
                .raw_headers
                .values()
                .any(|v| known.within(&String::from_utf8_lossy(v.as_bytes())))
            || body_text(response).is_some_and(|text| known.within(&text)))
}

/// `known` is `None` for a batch run, which keeps no values at all. Otherwise a rule's values are
/// hidden where they hold one of the known secrets, not merely because the request used one.
pub(super) fn http_observed(
    rules: &[Rule],
    response: &Response,
    schemas: &Value,
    known: Option<&Masks>,
) -> Vec<Verdict> {
    if rules.is_empty() {
        return vec![];
    }
    let body = Body::new(body_text(response).map(Cow::Owned));
    let private = known.map(|_| false);
    let body_private = OnceCell::new();
    rules
        .iter()
        .map(|r| {
            if r.selector.len() > 4096 || r.expected.len() > 8192 {
                return Verdict::rule(r, false, &Observed::State("unavailable"), private);
            }
            let mut hide = known.map(|known| known.within(&r.expected));
            let value = match r.target.as_str() {
                "status" => Observed::Value(response.status.to_string()),
                "time" => Observed::Value(response.elapsed_ms.to_string()),
                "size" => Observed::Value(response.size.to_string()),
                "header" => {
                    hide = hide.map(|secret| {
                        secret
                            || response.headers.iter().any(|h| {
                                h.name.eq_ignore_ascii_case(&r.selector) && h.value.contains("••••")
                            })
                    });
                    match hyper::header::HeaderName::from_bytes(r.selector.as_bytes()) {
                        Err(_) => Observed::State("unavailable"),
                        Ok(name) => match response.raw_headers.get(name) {
                            None => Observed::Missing,
                            Some(v) => v.to_str().map_or(Observed::State("unavailable"), |s| {
                                Observed::Value(s.to_owned())
                            }),
                        },
                    }
                }
                "schema" => {
                    let schema = schemas
                        .get(response.status.to_string())
                        .or_else(|| schemas.get(format!("{}XX", response.status / 100)))
                        .or_else(|| schemas.get("default"));
                    Observed::State(match (schema, body.json()) {
                        (None, _) => "schemaMissing",
                        (_, None) => "unavailable",
                        (Some(schema), Some(doc)) => match jsonschema::validator_for(schema) {
                            Ok(v) if v.is_valid(doc) => "schemaValid",
                            Ok(_) => "schemaInvalid",
                            Err(_) => "schemaUnreadable",
                        },
                    })
                }
                _ => {
                    hide = hide.map(|secret| {
                        secret
                            || *body_private
                                .get_or_init(|| body.text.as_deref().is_some_and(private_text))
                    });
                    body.observe(r)
                }
            };
            if let (Some(known), Observed::Value(seen)) = (known, &value) {
                hide = hide.map(|secret| secret || known.within(seen));
            }
            verdict(r, value, hide)
        })
        .collect()
}
pub(super) fn tcp(
    rules: &[Rule],
    text: Option<&str>,
    fields: Option<&Value>,
    bytes: &[u8],
    elapsed_ms: f64,
) -> Vec<Verdict> {
    tcp_observed(rules, text, fields, bytes, elapsed_ms, None)
}
pub(super) fn tcp_observed(
    rules: &[Rule],
    text: Option<&str>,
    fields: Option<&Value>,
    bytes: &[u8],
    elapsed_ms: f64,
    private: Option<bool>,
) -> Vec<Verdict> {
    let body = Body::new(text.map(Cow::Borrowed));
    rules
        .iter()
        .map(|r| {
            if r.selector.len() > 4096 || r.expected.len() > 8192 {
                return Verdict::rule(r, false, &Observed::State("unavailable"), private);
            }
            let value = match r.target.as_str() {
                "field" => fields.map_or(Observed::State("unavailable"), |fields| {
                    super::tcp::extract::field(fields, &r.selector)
                        .map(value_text)
                        .into()
                }),
                "time" => Observed::Value(elapsed_ms.to_string()),
                "size" => Observed::Value(bytes.len().to_string()),
                "hex" => super::tcp::extract::hex_at(bytes, &r.selector)
                    .map_or(Observed::State("unavailable"), Observed::from),
                _ => body.observe(r),
            };
            verdict(r, value, private)
        })
        .collect()
}

#[cfg(test)]
mod observations_test;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn missing_requires_a_successfully_evaluated_path() {
        for (target, text, absent, invalid) in [
            ("jsonPath", r#"{"orders":[]}"#, "$.missing", "$.missing["),
            ("xPath", "<orders/>", "//missing", "//missing["),
        ] {
            let body = Body::new(Some(Cow::Borrowed(text)));
            for (path, passed) in [(absent, true), (invalid, false)] {
                let rule = Rule {
                    target: target.into(),
                    selector: path.into(),
                    op: "missing".into(),
                    ..Rule::default()
                };
                assert_eq!(
                    verdict(&rule, body.observe(&rule), None).passed,
                    passed,
                    "{path}"
                );
            }
        }
    }

    #[test]
    fn field_and_json_conditions_hide_values() {
        let rules: Vec<Rule> = serde_json::from_value(serde_json::json!([
            {"target":"field","selector":"code","op":"eq","expected":"0000"},
            {"target":"jsonPath","selector":"$.rows","op":"lengthGt","expected":"0"},
            {"target":"size","op":"range","expected":"1..8"}
        ]))
        .unwrap();
        let result = tcp(
            &rules,
            Some(r#"{"rows":[1]}"#),
            Some(&serde_json::json!({"code":"0000"})),
            &[0; 10],
            4.,
        );
        assert!(result[0].passed && result[1].passed && !result[2].passed);
        assert!(!serde_json::to_string(&result).unwrap().contains("0000"));
    }
}

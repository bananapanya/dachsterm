//! Assertions return labels and verdicts only. Response values can contain credentials.
use super::{
    extraction::{json, xml},
    http::Response,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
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
}
#[derive(Clone, Serialize)]
pub(crate) struct Verdict {
    pub label: String,
    pub passed: bool,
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
    fn value(&self, r: &Rule) -> Option<String> {
        match r.target.as_str() {
            "body" => self.text.as_deref().map(str::to_owned),
            "jsonPath" => json::first(self.json()?, &r.selector).map(value_text),
            "xPath" => self
                .xml
                .get_or_init(|| xml::Document::parse(self.text.as_deref()?))
                .as_ref()?
                .first(&r.selector),
            _ => None,
        }
    }
}
fn value_text(v: &Value) -> String {
    v.as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| v.to_string())
}
fn matches(rule: &Rule, value: Option<String>) -> bool {
    if rule.op == "exists" {
        return value.is_some();
    }
    if rule.op == "missing" {
        return value.is_none();
    }
    let Some(actual) = value else { return false };
    let expected = &rule.expected;
    match rule.op.as_str() {
        "eq" => actual == *expected,
        "ne" => actual != *expected,
        "contains" => actual.contains(expected),
        "regex" => regex::RegexBuilder::new(expected)
            .size_limit(512 * 1024)
            .build()
            .is_ok_and(|r| r.is_match(&actual)),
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
        "lengthGt" => {
            let length = serde_json::from_str::<Value>(&actual)
                .ok()
                .and_then(|v| match v {
                    Value::Array(a) => Some(a.len()),
                    Value::Object(o) => Some(o.len()),
                    _ => None,
                })
                .unwrap_or_else(|| actual.chars().count());
            expected.parse::<usize>().is_ok_and(|n| length > n)
        }
        _ => false,
    }
}

fn check(rules: &[Rule], mut evaluate: impl FnMut(&Rule) -> bool) -> Vec<Verdict> {
    rules
        .iter()
        .map(|rule| Verdict {
            label: if rule.label.is_empty() {
                rule.target.clone()
            } else {
                rule.label.clone()
            },
            passed: rule.selector.len() <= 4096 && rule.expected.len() <= 8192 && evaluate(rule),
        })
        .collect()
}
pub(super) fn http(rules: &[Rule], response: &Response, schemas: &Value) -> Vec<Verdict> {
    if rules.is_empty() {
        return vec![];
    }
    let text = (!response.truncated)
        .then(|| STANDARD.decode(&response.body_base64).ok())
        .flatten()
        .map(|bytes| Cow::Owned(super::extraction::decode(&bytes, &response.raw_headers)));
    let body = Body::new(text);
    check(rules, |r| {
        let value = match r.target.as_str() {
            "status" => Some(response.status.to_string()),
            "time" => Some(response.elapsed_ms.to_string()),
            "size" => Some(response.size.to_string()),
            "header" => response
                .raw_headers
                .get(&r.selector)
                .and_then(|v| v.to_str().ok())
                .map(str::to_owned),
            "schema" => {
                let schema = schemas
                    .get(response.status.to_string())
                    .or_else(|| schemas.get(format!("{}XX", response.status / 100)))
                    .or_else(|| schemas.get("default"));
                return schema.zip(body.json()).is_some_and(|(s, v)| {
                    jsonschema::validator_for(s).is_ok_and(|validator| validator.is_valid(v))
                });
            }
            _ => body.value(r),
        };
        matches(r, value)
    })
}
pub(super) fn tcp(
    rules: &[Rule],
    text: Option<&str>,
    fields: Option<&Value>,
    bytes: &[u8],
    elapsed_ms: f64,
) -> Vec<Verdict> {
    let body = Body::new(text.map(Cow::Borrowed));
    check(rules, |r| {
        matches(
            r,
            match r.target.as_str() {
                "field" => fields
                    .and_then(|f| super::tcp::extract::field(f, &r.selector))
                    .map(value_text),
                "time" => Some(elapsed_ms.to_string()),
                "size" => Some(bytes.len().to_string()),
                "hex" => super::tcp::extract::hex_at(bytes, &r.selector),
                _ => body.value(r),
            },
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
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

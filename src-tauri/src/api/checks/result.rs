use super::Rule;
use crate::api::request::sensitive_name;
use serde::Serialize;

const MASK: &str = "••••";

fn short(text: &str) -> String {
    if text.len() <= 256 {
        return text.to_owned();
    }
    let mut end = 256;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &text[..end])
}

pub(super) fn private_text(text: &str) -> bool {
    if sensitive_name(text) {
        return true;
    }
    let s = text.to_ascii_lowercase();
    [
        "bearer ",
        "basic ",
        "private key",
        "privatekey",
        "private_key",
        "private-key",
        "passphrase",
    ]
    .iter()
    .any(|marker| s.contains(marker))
}

pub(super) enum Observed {
    Value(String),
    Missing,
    State(&'static str),
}
impl From<Option<String>> for Observed {
    fn from(value: Option<String>) -> Self {
        value.map_or(Self::Missing, Self::Value)
    }
}

#[derive(Clone, Serialize)]
pub(crate) struct Verdict {
    pub label: String,
    pub passed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<Detail>,
}

#[derive(Clone, Serialize)]
struct Detail {
    target: String,
    selector: String,
    op: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    expected: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    actual: Option<String>,
    state: &'static str,
}
impl Verdict {
    pub(in crate::api) fn extraction(name: String, passed: bool) -> Self {
        Self {
            label: short(&name),
            passed,
            kind: Some("extraction"),
            detail: None,
        }
    }
    pub(in crate::api) fn bytes(&self) -> usize {
        self.label.len()
            + 128
            + self.detail.as_ref().map_or(0, |d| {
                d.target.len()
                    + d.selector.len()
                    + d.op.len()
                    + d.expected.as_ref().map_or(0, String::len)
                    + d.actual.as_ref().map_or(0, String::len)
                    + 160
            })
    }
    pub(super) fn rule(
        rule: &Rule,
        passed: bool,
        observed: &Observed,
        private: Option<bool>,
    ) -> Self {
        let label = if rule.label.is_empty() {
            &rule.target
        } else {
            &rule.label
        };
        Self {
            label: short(label),
            passed,
            kind: None,
            detail: private.map(|hide| {
                let selector_secret = private_text(&rule.selector);
                let selector =
                    if (hide || selector_secret) && rule.selector.contains(['=', '"', '\'']) {
                        MASK.into()
                    } else {
                        short(&rule.selector)
                    };
                let exists = matches!(rule.op.as_str(), "exists" | "missing");
                let metadata = matches!(rule.target.as_str(), "status" | "time" | "size");
                let expected = (!exists && rule.target != "schema").then(|| {
                    if rule.private_expected
                        || (hide && !metadata)
                        || selector_secret
                        || private_text(&rule.expected)
                    {
                        MASK.into()
                    } else {
                        short(&rule.expected)
                    }
                });
                let (actual, state) = match observed {
                    Observed::State(s) => (None, *s),
                    Observed::Missing => (None, "missing"),
                    Observed::Value(_) if exists => (None, "present"),
                    Observed::Value(v)
                        if (!metadata && (rule.private_expected || hide || selector_secret))
                            || private_text(v) =>
                    {
                        (None, "masked")
                    }
                    Observed::Value(v) => (Some(short(v)), "value"),
                };
                Detail {
                    target: short(&rule.target),
                    selector,
                    op: short(&rule.op),
                    expected,
                    actual,
                    state,
                }
            }),
        }
    }
}

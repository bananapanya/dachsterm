use super::{INVALID, LIMIT, Result, Spec, codec};
use crate::api::{
    checks::Verdict,
    collection,
    commands::with_collection_state,
    env, extraction,
    http::{RequestInput, model::Field},
    registered, vars,
};
use serde::Deserialize;
use serde_json::Value;
use std::path::Path;
use tauri::AppHandle;
use zeroize::Zeroizing;

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Context {
    variables: Vec<Field>,
    pre_request: Vec<Field>,
    extract: Vec<extraction::Rule>,
}
enum Selector {
    Field(String),
    Hex(usize, usize),
    Regex(regex::Regex),
}
struct Rule {
    name: String,
    scope: String,
    source: Selector,
}
pub(super) struct Capture {
    app: AppHandle,
    id: String,
    rules: Vec<Rule>,
}
struct Assignment {
    name: String,
    scope: String,
    value: Option<Zeroizing<String>>,
}
pub(super) struct Values(Vec<Assignment>);
pub(in crate::api) fn hex_at(
    bytes: &[u8],
    selector: &str,
) -> std::result::Result<Option<String>, ()> {
    let (offset, len) = range(selector).ok_or(())?;
    Ok(bytes.get(offset..offset + len).map(codec::show_hex))
}
fn range(text: &str) -> Option<(usize, usize)> {
    let (at, len) = text.split_once(':')?;
    let at = at.trim().parse::<usize>().ok()?;
    let len = len.trim().parse::<usize>().ok()?;
    (at < codec::MAX_MESSAGE && (1..=codec::MAX_MESSAGE).contains(&len)).then_some((at, len))
}
pub(in crate::api) fn field<'a>(fields: &'a Value, selector: &str) -> Option<&'a Value> {
    fields.get(selector).or_else(|| fields.pointer(selector))
}
impl Context {
    pub(super) fn prepare(&mut self, app: AppHandle, dir: &Path) -> Result<Option<Capture>> {
        if self.variables.len() + self.pre_request.len() > 2048 || self.extract.len() > 128 {
            return Err(LIMIT.into());
        }
        let mut rules = vec![];
        for r in std::mem::take(&mut self.extract)
            .into_iter()
            .filter(|r| r.enabled)
        {
            env::valid_key(&r.name)?;
            if !matches!(r.scope.as_str(), "runtime" | "environment") || r.expression.len() > 4096 {
                return Err(INVALID.into());
            }
            let source = match r.source.as_str() {
                "regex" => Selector::Regex(
                    regex::RegexBuilder::new(&r.expression)
                        .size_limit(256 * 1024)
                        .build()
                        .map_err(|_| INVALID)?,
                ),
                "field" => Selector::Field(r.expression),
                "hex" => {
                    let (offset, len) = range(&r.expression).ok_or(INVALID)?;
                    Selector::Hex(offset, len)
                }
                _ => return Err(INVALID.into()),
            };
            rules.push(Rule {
                name: r.name,
                scope: r.scope,
                source,
            });
        }
        if rules.is_empty() {
            return Ok(None);
        }
        Ok(Some(Capture {
            app,
            id: collection::identity(dir)?.0,
            rules,
        }))
    }
    pub(super) fn render(
        &self,
        bindings: vars::Bindings,
        private: &Path,
        value: &mut Value,
    ) -> Result<bool> {
        let input = RequestInput {
            variables: self.variables.clone(),
            pre_request: self.pre_request.clone(),
            ..Default::default()
        };
        vars::message(bindings, private, value, &input)
    }
}
impl Capture {
    /// Whether a rule stores what it reads as a secret, so the message it reads from is hidden.
    /// Merely having a rule no longer hides every received message.
    pub fn secret(&self) -> bool {
        self.rules
            .iter()
            .any(|r| r.scope != "runtime" || env::runtime_secret(&r.name, ""))
    }
    pub fn select(
        &self,
        fields: Option<&Value>,
        text: Option<&str>,
        bytes: &[u8],
    ) -> Result<Values> {
        let mut total = 0;
        let mut values = vec![];
        for r in &self.rules {
            let value = match &r.source {
                Selector::Regex(re) => text
                    .and_then(|s| re.captures(s))
                    .and_then(|c| c.get(1))
                    .map(|m| m.as_str().to_owned()),
                Selector::Field(key) => fields
                    .and_then(|f| field(f, key))
                    .map(|v| v.as_str().map_or_else(|| v.to_string(), str::to_owned)),
                Selector::Hex(at, len) => at
                    .checked_add(*len)
                    .and_then(|end| bytes.get(*at..end))
                    .map(codec::show_hex),
            };
            total += value.as_ref().map_or(0, String::len);
            if total > 1024 * 1024 {
                return Err(LIMIT.into());
            }
            values.push(Assignment {
                name: r.name.clone(),
                scope: r.scope.clone(),
                value: value.map(Zeroizing::new),
            });
        }
        Ok(Values(values))
    }
    pub async fn store(&self, spec: &Spec, values: Values) -> Result<Vec<Verdict>> {
        let (root, wanted, env) = (
            spec.selected.clone(),
            self.id.clone(),
            spec.environment.clone(),
        );
        with_collection_state(self.app.clone(), move |state| {
            let dir = registered(&state.store, &root)?;
            if collection::identity(&dir)?.0 != wanted {
                return Err(INVALID.into());
            }
            let mut out = Vec::new();
            for Assignment { name, scope, value } in values.0 {
                let passed = if let Some(v) = value {
                    env::store_extracted(state, &dir, &env, &name, &v, &scope)?;
                    true
                } else {
                    false
                };
                out.push(Verdict::extraction(name, passed));
            }
            Ok(out)
        })
        .await
    }
}

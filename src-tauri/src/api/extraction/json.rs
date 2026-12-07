use super::SelectorError;
use regex::Regex;
use serde_json::Value;
use std::{collections::HashSet, sync::LazyLock};

static STEP: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r#"^(?:(\.{1,2})([\w$-]+|\*)|\[(\d+|\*)\]|\[(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\]|\[\?\(@\.([\w$-]+)\s*==\s*('[^']*'|"(?:[^"\\]|\\.)*"|true|false|null|-?\d+(?:\.\d+)?)\)\])"#
).expect("JSONPath step grammar")
});

fn children(v: &Value) -> Box<dyn Iterator<Item = &Value> + '_> {
    match v {
        Value::Array(a) => Box::new(a.iter()),
        Value::Object(o) => Box::new(o.values()),
        _ => Box::new(std::iter::empty()),
    }
}

pub(in crate::api) fn first<'a>(root: &'a Value, path: &str) -> Option<&'a Value> {
    lookup(root, path).ok().flatten()
}

pub(in crate::api) fn lookup<'a>(
    root: &'a Value,
    path: &str,
) -> Result<Option<&'a Value>, SelectorError> {
    let mut tail = path.strip_prefix('$').ok_or(SelectorError)?;
    let mut nodes = vec![root];
    let mut visits = 0;
    while !tail.is_empty() {
        let m = STEP.captures(tail).ok_or(SelectorError)?;
        tail = &tail[m.get(0).ok_or(SelectorError)?.end()..];
        let recursive = m.get(1).is_some_and(|v| v.as_str() == "..");
        let key = if let Some(key) = m.get(2).or_else(|| m.get(3)) {
            key.as_str().into()
        } else if let Some(key) = m.get(4) {
            serde_json::from_str::<String>(&format!("\"{}\"", key.as_str()))
                .map_err(|_| SelectorError)?
        } else if let Some(key) = m.get(5) {
            key.as_str().replace("\\'", "'").replace("\\\\", "\\")
        } else {
            String::new()
        };
        let predicate = if let (Some(name), Some(value)) = (m.get(6), m.get(7)) {
            let v = value.as_str();
            let v = if v.starts_with('\'') {
                Value::String(v[1..v.len() - 1].into())
            } else {
                serde_json::from_str(v).map_err(|_| SelectorError)?
            };
            Some((name.as_str(), v))
        } else {
            None
        };
        let wildcard = m
            .get(2)
            .or_else(|| m.get(3))
            .is_some_and(|v| v.as_str() == "*");
        let mut next = Vec::new();
        let mut seen = HashSet::new();
        nodes.reverse();
        while let Some(v) = nodes.pop() {
            visits += 1;
            if visits > 250_000 || next.len() > 100_000 {
                return Err(SelectorError);
            }
            if !seen.insert(std::ptr::from_ref(v)) {
                continue;
            }
            if let Some((key, want)) = &predicate {
                next.extend(children(v).filter(|child| child.get(*key) == Some(want)));
            } else if wildcard {
                next.extend(children(v));
            } else if let Some(found) = if v.is_array() {
                key.parse::<usize>().ok().and_then(|i| v.get(i))
            } else {
                v.get(&key)
            } {
                next.push(found);
            }
            if recursive {
                let nested: Vec<_> = children(v)
                    .filter(|c| c.is_array() || c.is_object())
                    .collect();
                nodes.extend(nested.into_iter().rev());
            }
        }
        nodes = next;
    }
    Ok(nodes.first().copied())
}

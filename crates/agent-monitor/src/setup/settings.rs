//! Changing one key of Claude Code's `settings.json` and leaving the rest as it was. Each top-level
//! value is kept as its original text, in its original order; only the whitespace between the
//! top-level entries is written again, with the file's own indentation and line ending.

use serde::Deserialize;
use serde::de::{Deserializer, MapAccess, Visitor};
use serde_json::value::RawValue;
use std::borrow::Cow;
use std::fmt;

/// An object's entries in file order, each value as its original JSON text.
pub(super) struct Entries<'a>(pub Vec<(String, Cow<'a, str>)>);

impl<'de> Deserialize<'de> for Entries<'de> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Ordered;
        impl<'de> Visitor<'de> for Ordered {
            type Value = Entries<'de>;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a JSON object")
            }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
                let mut entries = Vec::new();
                while let Some((key, value)) = map.next_entry::<String, &'de RawValue>()? {
                    entries.push((key, Cow::Borrowed(value.get())));
                }
                Ok(Entries(entries))
            }
        }
        deserializer.deserialize_map(Ordered)
    }
}

impl<'a> Entries<'a> {
    /// `None` when the text is not one JSON object.
    pub fn parse(text: &'a str) -> Option<Self> {
        serde_json::from_str(text).ok()
    }

    /// The value that counts: JSON readers keep the last of repeated keys.
    pub fn get(&self, key: &str) -> Option<&str> {
        self.0
            .iter()
            .rev()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_ref())
    }

    /// Replaces the key's value where it stands, or adds it at the end.
    pub fn set(&mut self, key: &str, value: String) {
        let last = self.0.iter().rposition(|(k, _)| k == key);
        match last {
            Some(at) => {
                self.0[at].1 = Cow::Owned(value);
                // Earlier repeats of the key go; the one just set stays.
                let mut index = 0;
                self.0.retain(|(k, _)| {
                    let keep = k != key || index == at;
                    index += 1;
                    keep
                });
            }
            None => self.0.push((key.to_owned(), Cow::Owned(value))),
        }
    }

    pub fn remove(&mut self, key: &str) {
        self.0.retain(|(k, _)| k != key);
    }
}

/// How the file lays out its entries, so the written file looks like the one read.
#[derive(Clone)]
pub(super) struct Layout {
    pub indent: String,
    pub newline: &'static str,
}

impl Layout {
    pub fn of(text: &str) -> Self {
        let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
        // The whitespace that starts the first key's line.
        let indent = text
            .find('{')
            .and_then(|open| {
                let rest = &text[open + 1..];
                let key = rest.find('"')?;
                let gap = &rest[..key];
                let line = &gap[gap.rfind('\n')? + 1..];
                (!line.is_empty() && line.bytes().all(|b| b == b' ' || b == b'\t'))
                    .then(|| line.to_owned())
            })
            .unwrap_or_else(|| "  ".to_owned());
        Layout { indent, newline }
    }

    /// The object's text, its entries one level deeper than `level`.
    pub fn object(&self, entries: &Entries, level: usize) -> String {
        if entries.0.is_empty() {
            return "{}".to_owned();
        }
        let inner = self.indent.repeat(level + 1);
        let lines: Vec<String> = entries
            .0
            .iter()
            .map(|(key, value)| format!("{inner}{}: {value}", json_string(key)))
            .collect();
        format!(
            "{{{nl}{}{nl}{}}}",
            lines.join(&format!(",{}", self.newline)),
            self.indent.repeat(level),
            nl = self.newline
        )
    }

    /// An array's text, its items (JSON texts) one level deeper than `level`.
    pub fn array(&self, items: &[String], level: usize) -> String {
        if items.is_empty() {
            return "[]".to_owned();
        }
        let inner = self.indent.repeat(level + 1);
        let lines: Vec<String> = items.iter().map(|item| format!("{inner}{item}")).collect();
        format!(
            "[{nl}{}{nl}{}]",
            lines.join(&format!(",{}", self.newline)),
            self.indent.repeat(level),
            nl = self.newline
        )
    }

    /// The whole file: the top-level object and a final line ending.
    pub fn file(&self, entries: &Entries) -> String {
        format!("{}{}", self.object(entries, 0), self.newline)
    }
}

pub(super) fn json_string(text: &str) -> String {
    serde_json::to_string(text).expect("a string always serializes")
}

/// The `command` of a `statusLine` value, when it runs one.
pub(super) fn command_of(status_line: &str) -> Option<String> {
    #[derive(Deserialize)]
    struct Line {
        #[serde(rename = "type")]
        kind: Option<String>,
        command: Option<String>,
    }
    let line: Line = serde_json::from_str(status_line).ok()?;
    if line.kind.as_deref().is_some_and(|kind| kind != "command") {
        return None;
    }
    line.command.filter(|command| !command.trim().is_empty())
}

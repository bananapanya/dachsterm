//! App-owned messages keep their translation key across IPC. Raw server text is always literal.
use serde::Serialize;
use std::{collections::BTreeMap, fmt, sync::LazyLock};

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(transparent)]
pub struct MessageKey(&'static str);
include!(concat!(env!("OUT_DIR"), "/message_keys.rs"));

#[derive(Clone, Debug, Serialize)]
#[serde(untagged)]
pub enum UiText {
    Literal(String),
    Message {
        key: MessageKey,
        #[serde(skip_serializing_if = "BTreeMap::is_empty")]
        args: BTreeMap<&'static str, UiText>,
    },
}
impl UiText {
    pub fn key(key: MessageKey) -> Self {
        Self::with(key, [])
    }

    pub fn with<const N: usize>(key: MessageKey, args: [(&'static str, UiText); N]) -> Self {
        Self::Message {
            key,
            args: args.into(),
        }
    }
}

impl From<String> for UiText {
    fn from(text: String) -> Self {
        Self::Literal(text)
    }
}
impl From<&str> for UiText {
    fn from(text: &str) -> Self {
        Self::Literal(text.into())
    }
}

// Native diagnostics and non-UI callers use the default catalog.
impl fmt::Display for UiText {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        static KO: LazyLock<BTreeMap<String, String>> = LazyLock::new(|| {
            serde_json::from_str(include_str!("../../src/lib/i18n/ko.json"))
                .expect("Korean message catalog")
        });
        match self {
            Self::Literal(text) => f.write_str(text),
            Self::Message { key, args } => {
                let mut rest = KO.get(key.0).map_or(key.0, String::as_str);
                while let Some((prefix, tail)) = rest.split_once('{') {
                    let Some((name, suffix)) = tail.split_once('}') else {
                        break;
                    };
                    f.write_str(prefix)?;
                    match args.get(name) {
                        Some(value) => write!(f, "{value}")?,
                        None => write!(f, "{{{name}}}")?,
                    }
                    rest = suffix;
                }
                f.write_str(rest)
            }
        }
    }
}
impl std::error::Error for UiText {}

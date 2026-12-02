//! App-owned messages keep their translation key across IPC. Raw server text is always literal.
use serde::Serialize;
use std::{
    collections::BTreeMap,
    fmt,
    sync::atomic::{AtomicBool, Ordering},
};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(transparent)]
pub struct MessageKey {
    id: &'static str,
    #[serde(skip)]
    ko: &'static str,
    #[serde(skip)]
    en: &'static str,
}
static ENGLISH: AtomicBool = AtomicBool::new(false);
pub(crate) fn load_locale(store: &crate::storage::Store) {
    ENGLISH.store(
        store.setting("uiLocale").as_deref() == Ok("en"),
        Ordering::Release,
    );
}

#[tauri::command]
pub async fn ui_set_locale(app: tauri::AppHandle, locale: String) -> crate::storage::Result<()> {
    use tauri::Manager;
    let english = match locale.as_str() {
        "ko" => false,
        "en" => true,
        _ => return Err(MessageKey::NATIVE_LOCALE_UNSUPPORTED.into()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<crate::AppState>();
        let _guard = state.mutation.lock().unwrap();
        let _previous = ENGLISH.swap(english, Ordering::AcqRel);
        #[cfg(target_os = "macos")]
        if _previous != english {
            let menu = crate::macos_menu::build(&app).map_err(|e| e.to_string())?;
            app.set_menu(menu).map_err(|e| e.to_string())?;
        }
        state.store.set_setting("uiLocale", &locale)
    })
    .await
    .map_err(|_| MessageKey::NATIVE_LOCALE_SAVE_FAILED.to_string())?
}
impl MessageKey {
    pub fn text(self) -> &'static str {
        if ENGLISH.load(Ordering::Acquire) {
            self.en
        } else {
            self.ko
        }
    }
    pub fn format(self, args: &[(&str, &dyn fmt::Display)]) -> String {
        let mut result = String::new();
        let mut rest = self.text();
        while let Some((prefix, tail)) = rest.split_once('{') {
            let Some((name, suffix)) = tail.split_once('}') else {
                break;
            };
            result.push_str(prefix);
            if let Some((_, value)) = args.iter().find(|(key, _)| *key == name) {
                use fmt::Write;
                write!(result, "{value}").expect("write to String");
            } else {
                result.push('{');
                result.push_str(name);
                result.push('}');
            }
            rest = suffix;
        }
        result.push_str(rest);
        result
    }
}
impl From<MessageKey> for String {
    fn from(key: MessageKey) -> String {
        key.text().to_owned()
    }
}
impl fmt::Display for MessageKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.text())
    }
}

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

impl From<MessageKey> for UiText {
    fn from(key: MessageKey) -> Self {
        Self::key(key)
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

// Native diagnostics use the current display language.
impl fmt::Display for UiText {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Literal(text) => f.write_str(text),
            Self::Message { key, args } => {
                let mut rest = key.text();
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

//! How a saved session opens on double-click (AC.6, docs/design/agent-chat.md §3). Absent follows
//! the app-wide chat setting. Like `tmux_session` it is this PC's display preference: a session
//! file neither carries nor sets it.
use super::{Profile, Result};
use crate::ui_text::MessageKey as Msg;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OpenAs {
    Terminal,
    Chat,
}

impl Profile {
    pub(crate) fn check_open_as(&self) -> Result<()> {
        if self.open_as.is_some() && self.protocol != "ssh" {
            return Err(Msg::NATIVE_STORAGE_CHAT_IS_ONLY_AVAILABLE_FOR_SSH.into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_ssh_session_opens_as_a_chat() {
        let mut p = crate::storage::tests::profile();
        p.open_as = Some(OpenAs::Chat);
        assert!(p.check_open_as().is_ok());
        p.protocol = "telnet".into();
        assert!(p.check_open_as().is_err());
        p.open_as = None;
        assert!(p.check_open_as().is_ok());
    }

    #[test]
    fn reads_the_saved_names_and_leaves_an_absent_one_out() {
        let mut p = crate::storage::tests::profile();
        let json = serde_json::to_string(&p).unwrap();
        assert!(!json.contains("openAs"));
        p.open_as = Some(OpenAs::Chat);
        let json = serde_json::to_string(&p).unwrap();
        assert!(json.contains("\"openAs\":\"chat\""));
        let back: Profile = serde_json::from_str(&json).unwrap();
        assert_eq!(back.open_as, Some(OpenAs::Chat));
        let wrong = json.replace("\"chat\"", "\"window\"");
        assert!(serde_json::from_str::<Profile>(&wrong).is_err());
    }
}

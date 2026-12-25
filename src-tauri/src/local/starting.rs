//! A tab's place while its shell starts. Starting one creates a PTY and a process and may open a
//! log file, and key input, ACKs and closing need the tab list on the main thread meanwhile.
use super::{Control, Locals};
use crate::{storage::Result, ui_text::MessageKey as Msg};
use std::{
    collections::HashMap,
    sync::{Arc, atomic::Ordering},
};

const MAX_TABS: usize = 32;
/// Whether each starting tab was closed meanwhile.
pub(super) type Tabs = HashMap<String, bool>;

/// Holds the ID until `opened`, or gives it back when the start fails.
pub(super) struct Starting {
    locals: Arc<Locals>,
    id: String,
}
impl Locals {
    /// Two starts with one ID would leave the first one's process without a tab.
    pub(super) fn starting(self: &Arc<Self>, id: &str) -> Result<Starting> {
        let entries = self.entries.lock().unwrap();
        let mut starting = self.starting.lock().unwrap();
        if self.closing.load(Ordering::SeqCst) {
            return Err(Msg::NATIVE_LOCAL_APPLICATION_IS_CLOSING.into());
        }
        if entries.contains_key(id)
            || entries.len() + starting.len() >= MAX_TABS
            || starting.contains_key(id)
        {
            return Err(Msg::NATIVE_LOCAL_LOCAL_TERMINAL_ID_IS_DUPLICATED.into());
        }
        starting.insert(id.into(), false);
        Ok(Starting {
            locals: self.clone(),
            id: id.into(),
        })
    }
    /// Whether the tab is open or its shell is still starting. What belongs to a tab, such as its
    /// place in the agent channel, is made before the shell runs and must last through the start.
    pub(crate) fn present(&self, id: &str) -> bool {
        let entries = self.entries.lock().unwrap();
        entries.contains_key(id) || self.starting.lock().unwrap().contains_key(id)
    }
    /// A tab that is still starting ends as soon as it has started.
    pub(super) fn close(&self, id: &str) {
        let entries = self.entries.lock().unwrap();
        let open = entries.get(id).cloned();
        if open.is_none()
            && let Some(closed) = self.starting.lock().unwrap().get_mut(id)
        {
            *closed = true;
        }
        drop(entries);
        if let Some(control) = open {
            control.stop();
        }
    }
}
impl Starting {
    /// `shutdown` stops the tabs it finds, so a shell that started during it is stopped here.
    pub(super) fn opened(self, control: &Arc<Control>) -> Result<()> {
        let mut entries = self.locals.entries.lock().unwrap();
        if self.locals.closing.load(Ordering::SeqCst) {
            control.stop();
            return Err(Msg::NATIVE_LOCAL_APPLICATION_IS_CLOSING.into());
        }
        entries.insert(self.id.clone(), control.clone());
        let closed = self.locals.starting.lock().unwrap().get(&self.id) == Some(&true);
        drop(entries);
        if closed {
            control.stop();
        }
        Ok(())
    }
}
impl Drop for Starting {
    fn drop(&mut self) {
        self.locals.starting.lock().unwrap().remove(&self.id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_starting_tab_counts_and_gives_its_place_back() {
        let locals = Arc::new(Locals::default());
        let held: Vec<_> = (0..MAX_TABS)
            .map(|i| locals.starting(&i.to_string()).unwrap())
            .collect();
        assert!(locals.starting("one more").is_err());
        drop(held);
        let first = locals.starting("a").unwrap();
        assert!(locals.starting("a").is_err(), "the same ID twice");
        // Input and ACKs of other tabs go on while this one starts.
        assert!(locals.entries.try_lock().is_ok());
        locals.close("a");
        assert_eq!(locals.starting.lock().unwrap().get("a"), Some(&true));
        drop(first);
        assert!(locals.starting("a").is_ok());
        locals.close("nothing");
        assert!(locals.starting.lock().unwrap().is_empty());
        locals.shutdown();
        assert!(locals.starting("b").is_err());
    }

    /// The agent channel asks this every two seconds, and a member whose tab is gone leaves it.
    #[test]
    fn a_tab_is_present_while_its_shell_starts() {
        let locals = Arc::new(Locals::default());
        assert!(!locals.present("a"));
        let starting = locals.starting("a").unwrap();
        assert!(locals.present("a"));
        assert!(locals.control("a").is_err(), "no shell to type into yet");
        drop(starting);
        assert!(!locals.present("a"), "a failed start leaves no tab");
    }
}

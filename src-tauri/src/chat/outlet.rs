//! Where a chat's events go (AC.4): the channel of the tab that shows it, or held while the tab
//! moves to a window of its own, so nothing the agent says in between is lost.
use super::ChatEvent;
use tauri::ipc::Channel;

/// Events kept while a tab moves. A move takes a second or two; an agent that writes more than
/// this meanwhile loses the oldest, and the new window shows a turn that was cut short.
const MAX_HELD: usize = 10_000;

#[derive(Default)]
pub(super) enum Outlet {
    /// No tab yet.
    #[default]
    None,
    Tab(Channel<ChatEvent>),
    Moving(Vec<ChatEvent>),
}

impl Outlet {
    /// The channel to send `event` on, or none when it was held or there is no tab.
    pub(super) fn route(&mut self, event: ChatEvent) -> Option<(Channel<ChatEvent>, ChatEvent)> {
        match self {
            Self::Tab(channel) => Some((channel.clone(), event)),
            Self::Moving(held) => {
                if held.len() == MAX_HELD {
                    held.remove(0);
                }
                held.push(event);
                None
            }
            Self::None => None,
        }
    }

    /// Takes what was held so far for sending to `channel`, or, once nothing is left, makes
    /// `channel` the outlet. Called until it gives back nothing, which keeps the order: events that
    /// arrive while the held ones are sent are held too and go in the next round.
    pub(super) fn drain_into(&mut self, channel: &Channel<ChatEvent>) -> Vec<ChatEvent> {
        match self {
            Self::Moving(held) if !held.is_empty() => std::mem::take(held),
            _ => {
                *self = Self::Tab(channel.clone());
                Vec::new()
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(n: usize) -> ChatEvent {
        ChatEvent::Text {
            text: n.to_string(),
        }
    }

    #[test]
    fn holds_events_while_moving_and_keeps_the_newest() {
        let mut outlet = Outlet::Moving(Vec::new());
        for n in 0..MAX_HELD + 2 {
            assert!(outlet.route(text(n)).is_none());
        }
        let Outlet::Moving(held) = &outlet else {
            panic!("still moving");
        };
        assert_eq!(held.len(), MAX_HELD);
        assert_eq!(held[0], text(2));
        assert!(Outlet::None.route(text(0)).is_none());
    }

    #[test]
    fn the_new_tab_gets_what_was_held_first_and_in_order() {
        let channel: Channel<ChatEvent> = Channel::new(|_| Ok(()));
        let mut outlet = Outlet::Moving(vec![text(1)]);
        assert_eq!(outlet.drain_into(&channel), [text(1)]);
        // Written while the first ones were being sent: held for the next round.
        assert!(outlet.route(text(2)).is_none());
        assert_eq!(outlet.drain_into(&channel), [text(2)]);
        assert!(outlet.drain_into(&channel).is_empty());
        assert!(matches!(outlet.route(text(3)), Some((_, event)) if event == text(3)));
    }
}

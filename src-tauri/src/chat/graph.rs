//! Whose each subagent event is, for the run graph (AC.7): subagents start subagents of their own
//! and run side by side, and their tool calls are steps of their own runs, not the conversation's.
use super::event::ChatEvent;
use std::collections::HashMap;

/// The subagents running in a chat and the tool calls they made.
#[derive(Default)]
pub struct Subagents {
    /// Each running subagent by what its own output carries: Claude's starting tool call, or
    /// Codex's thread. The value is the subagent's ID in the chat's events.
    running: HashMap<String, String>,
    /// Tool calls made by subagents, with the one that made each: a subagent started by such a
    /// call is that one's child.
    owners: HashMap<String, String>,
}

/// Calls remembered at once. A subagent that makes more still shows its steps; only children
/// started by its later calls are drawn as the conversation's.
const OWNED: usize = 4096;

impl Subagents {
    pub fn is_running(&self, key: &str) -> bool {
        self.running.contains_key(key)
    }

    /// The subagent whose output carries `key`, while it runs.
    pub fn agent_of(&self, key: &str) -> Option<String> {
        self.running.get(key).cloned()
    }

    /// Notes a subagent that `call` started, and says which subagent made that call, if one did.
    pub fn start(&mut self, key: &str, id: &str, call: &str) -> Option<String> {
        self.running.insert(key.into(), id.into());
        self.owners.get(call).cloned()
    }

    /// Forgets a subagent that ended. False when it was never one, such as a background command.
    pub fn finish(&mut self, id: &str) -> bool {
        let before = self.running.len();
        self.running.retain(|_, agent| agent != id);
        self.owners.retain(|_, agent| agent != id);
        self.running.len() != before
    }

    /// A subagent's own events as steps of its run: its tool calls and the subagents it starts.
    pub fn steps(&mut self, agent: &str, events: Vec<ChatEvent>) -> Vec<ChatEvent> {
        events
            .into_iter()
            .filter_map(|event| match event {
                ChatEvent::ToolStarted {
                    id, name, summary, ..
                } => {
                    if self.owners.len() < OWNED {
                        self.owners.insert(id.clone(), agent.into());
                    }
                    Some(ChatEvent::AgentStep {
                        agent: agent.into(),
                        id,
                        name,
                        summary,
                    })
                }
                ChatEvent::ToolFinished { id, ok, .. } => Some(ChatEvent::AgentStepDone {
                    agent: agent.into(),
                    id,
                    ok,
                }),
                event @ (ChatEvent::AgentStarted { .. } | ChatEvent::AgentFinished { .. }) => {
                    Some(event)
                }
                _ => None,
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_subagent_started_by_a_subagents_call_is_its_child() {
        let mut agents = Subagents::default();
        assert_eq!(agents.start("call-a", "a", "call-a"), None);
        let tool = ChatEvent::ToolStarted {
            id: "call-b".into(),
            name: "Agent".into(),
            summary: "look".into(),
            edit: None,
            body: String::new(),
        };
        let text = ChatEvent::Text {
            text: "the subagent's own words".into(),
        };
        assert_eq!(
            agents.steps("a", vec![text, tool]),
            [ChatEvent::AgentStep {
                agent: "a".into(),
                id: "call-b".into(),
                name: "Agent".into(),
                summary: "look".into(),
            }]
        );
        assert_eq!(agents.start("call-b", "b", "call-b"), Some("a".into()));
        assert_eq!(agents.agent_of("call-b").as_deref(), Some("b"));
        assert!(agents.finish("b"));
        assert!(!agents.finish("b"));
        assert!(agents.finish("a"));
        assert!(agents.owners.is_empty() && !agents.is_running("call-a"));
    }
}

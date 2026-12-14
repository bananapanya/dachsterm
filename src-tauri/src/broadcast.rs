use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState,
    local::Locals,
    ssh::{Connections, Input},
    storage::Result,
};
use serde::Serialize;
use std::sync::Mutex;
#[derive(Default)]
pub struct Broadcast {
    ids: Mutex<Vec<String>>,
}
#[derive(Serialize)]
pub struct Target {
    id: String,
    name: String,
    host: String,
    username: String,
}
#[derive(Serialize)]
pub struct Status {
    targets: Vec<Target>,
    selected: Vec<String>,
}
impl Broadcast {
    fn ready(connections: &Connections, locals: &Locals, id: &str) -> bool {
        connections.terminal_ready(id).is_ok() || locals.control(id).is_ok_and(|c| c.ready())
    }
    fn refresh(&self, connections: &Connections, locals: &Locals, ids: &mut Vec<String>) {
        // A connection change stops the whole group. A newly authenticated shell
        // must never silently inherit a previous broadcast selection.
        if ids.iter().any(|id| !Self::ready(connections, locals, id)) {
            ids.clear();
        }
    }
    pub fn set(
        &self,
        connections: &Connections,
        locals: &Locals,
        mut selected: Vec<String>,
    ) -> Result<()> {
        selected.sort();
        selected.dedup();
        if selected.len() == 1 || selected.len() > 32 {
            return Err(Msg::NATIVE_BROADCAST_MULTI_INPUT_ALLOWS_SELECTING_BETWEEN.into());
        }
        for id in &selected {
            if !Self::ready(connections, locals, id) {
                return Err(Msg::NATIVE_BROADCAST_ONLY_CONNECTED_TERMINALS_CAN_BE.into());
            }
        }
        *self.ids.lock().unwrap() = selected;
        Ok(())
    }
    pub fn status(&self, connections: &Connections, locals: &Locals) -> Status {
        let mut ids = self.ids.lock().unwrap();
        self.refresh(connections, locals, &mut ids);
        let candidates = connections
            .entries
            .lock()
            .unwrap()
            .iter()
            .map(|(id, c)| (id.clone(), c.clone()))
            .collect::<Vec<_>>();
        let mut targets = candidates
            .into_iter()
            .filter(|(id, _)| connections.terminal_ready(id).is_ok())
            .map(|(id, c)| Target {
                id,
                name: c.profile.name.clone(),
                host: c.profile.host.clone(),
                username: c.profile.username.clone(),
            })
            .collect::<Vec<_>>();
        targets.extend(locals.active().into_iter().map(|(id, c)| Target {
            id,
            name: c.name.clone(),
            host: "localhost".into(),
            username: Msg::TREE_LOCAL.into(),
        }));
        targets.sort_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
        Status {
            targets,
            selected: ids.clone(),
        }
    }
    /// `group` is true only for what the user typed. The terminal's answers to a program and what
    /// the app types for one shell go to `source` alone, or they land on other command lines.
    pub fn send(
        &self,
        connections: &Connections,
        locals: &Locals,
        source: &str,
        window: &str,
        data: &str,
        group: bool,
    ) -> Result<()> {
        if data.len() > 32768 {
            return Err(Msg::NATIVE_BROADCAST_INPUT_MUST_BE_LESS_THAN.into());
        }
        if locals.control(source).is_ok() {
            if window != "main" {
                return Err(Msg::NATIVE_BROADCAST_LOCAL_TERMINALS_CAN_ONLY_BE.into());
            }
        } else {
            connections.control(source)?.broker.check(window)?;
        }
        let mut ids = self.ids.lock().unwrap();
        // Typed input still stops a group that lost a member. An answer only needs its own shell.
        if group && ids.iter().any(|id| !Self::ready(connections, locals, id)) {
            ids.clear();
            return Err(Msg::NATIVE_BROADCAST_THE_TARGET_CONNECTION_HAS_BEEN.into());
        }
        let selected = recipients(&ids, source, group);
        let mut queues = Vec::new();
        let mut encoded = Vec::new();
        for id in &selected {
            if let Ok(c) = locals.control(id) {
                if !c.ready() {
                    return Err(Msg::NATIVE_BROADCAST_THE_LOCAL_TERMINAL_HAS_BEEN.into());
                }
                queues.push(c.input.clone());
                encoded.push(data.as_bytes().to_vec());
            } else {
                let c = connections.control(id)?;
                connections.inband.check_input(id)?;
                queues.push(c.input.clone());
                encoded.push(crate::encoding::encode(data, &c.profile.encoding)?);
            }
        }
        // Reserve every queue before sending to avoid partial delivery on encoding
        // or backpressure failure. Network failures after dispatch remain possible.
        dispatch(&queues, encoded)
    }
}
/// The group when typed input comes from one of its members, otherwise the source alone.
fn recipients(ids: &[String], source: &str, group: bool) -> Vec<String> {
    if group && ids.iter().any(|id| id == source) {
        ids.to_vec()
    } else {
        vec![source.to_string()]
    }
}
fn dispatch(queues: &[tokio::sync::mpsc::Sender<Input>], encoded: Vec<Vec<u8>>) -> Result<()> {
    let permits = queues
        .iter()
        .map(|queue| {
            queue
                .try_reserve()
                .map_err(|_| Msg::NATIVE_BROADCAST_THE_INPUT_TARGET_QUEUE_IS.to_string())
        })
        .collect::<Result<Vec<_>>>()?;
    for (permit, bytes) in permits.into_iter().zip(encoded) {
        permit.send(Input::Data(bytes));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_typed_input_reaches_the_group() {
        let ids = vec!["local".to_string(), "ssh".to_string()];
        assert_eq!(recipients(&ids, "local", true), ids);
        // A cursor position answer from the local console host is for that shell alone.
        assert_eq!(recipients(&ids, "local", false), vec!["local".to_string()]);
        assert_eq!(recipients(&ids, "other", true), vec!["other".to_string()]);
    }
    #[test]
    fn backpressure_does_not_partially_deliver_a_group() {
        let (first, mut first_rx) = tokio::sync::mpsc::channel(1);
        let (second, mut second_rx) = tokio::sync::mpsc::channel(1);
        second.try_send(Input::Data(b"occupied".to_vec())).unwrap();
        let queues = vec![first, second];
        assert!(dispatch(&queues, vec![b"command".to_vec(); 2]).is_err());
        assert!(first_rx.try_recv().is_err());
        assert!(second_rx.try_recv().is_ok());
        assert!(dispatch(&queues, vec![b"command".to_vec(); 2]).is_ok());
        for rx in [&mut first_rx, &mut second_rx] {
            match rx.try_recv().unwrap() {
                Input::Data(bytes) => assert_eq!(bytes, b"command"),
                _ => panic!("expected data"),
            }
        }
    }
}
#[tauri::command]
pub fn broadcast_status(state: tauri::State<AppState>) -> Status {
    state.broadcast.status(&state.connections, &state.locals)
}
#[tauri::command]
pub fn broadcast_set(state: tauri::State<AppState>, ids: Vec<String>) -> Result<()> {
    state.broadcast.set(&state.connections, &state.locals, ids)
}

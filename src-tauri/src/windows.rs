use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState,
    ssh::{Event, Sink},
    storage::{Profile, Result, named_workspaces::Bounds},
    window_restore::{WindowState, place},
};
use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
};
use tauri::{Manager, State, ipc::Channel};
pub struct Broker {
    inner: Mutex<Stream>,
}
struct Stream {
    target: Sink,
    history: VecDeque<Event>,
    bytes: usize,
    state: Option<Event>,
    owner: String,
}
impl Broker {
    pub fn new(target: Sink) -> Self {
        Self {
            inner: Mutex::new(Stream {
                target,
                history: VecDeque::new(),
                bytes: 0,
                state: None,
                owner: "main".into(),
            }),
        }
    }
    pub fn send(&self, event: Event) -> Result<()> {
        let mut s = self.inner.lock().unwrap();
        if let Event::Data { bytes, .. } = &event {
            s.bytes += bytes.len();
            s.history.push_back(event.clone());
            while s.bytes > 2 * 1024 * 1024 {
                if let Some(Event::Data { bytes, .. }) = s.history.pop_front() {
                    s.bytes -= bytes.len();
                }
            }
        } else if !matches!(
            event,
            Event::AgentSign(_)
                | Event::AgentNotice { .. }
                | Event::GitCredential(_)
                | Event::Inband(_)
        ) {
            // A sign request is answered once or refused by timeout. Replaying it to another
            // window would also hide the connection state behind it.
            s.state = Some(event.clone());
        }
        // The window is told outside the lock, so a slow window cannot hold up the connection's
        // other events. An event that races a hand-off is already in the history the new window
        // replays, and the old window it still reaches can no longer write.
        let target = s.target.clone();
        drop(s);
        target(event)
    }
    pub fn check(&self, label: &str) -> Result<()> {
        if self.inner.lock().unwrap().owner == label {
            Ok(())
        } else {
            Err(Msg::NATIVE_WINDOWS_ANOTHER_WINDOW_CURRENTLY_OWNS_THIS.into())
        }
    }
    pub fn attach(&self, label: String, target: Sink) -> Result<()> {
        // The replay stays under the lock: live output sent between taking the history and
        // switching the target would reach the new window before the replay that precedes it.
        let mut s = self.inner.lock().unwrap();
        target(Event::Replay { active: true })?;
        if let Some(state) = s.state.clone() {
            target(state)?;
        }
        for event in &s.history {
            target(event.clone())?;
        }
        target(Event::Replay { active: false })?;
        s.owner = label;
        s.target = target;
        Ok(())
    }
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detached {
    pub id: String,
    pub profile: Profile,
    pub cols: u32,
    pub rows: u32,
    /// The tab's folder and agent as its window last reported them, for the last work (AW.12).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restore: Option<WindowState>,
}
/// Moves a tab to a window of its own. A restored one (AW.12) comes back where it was, with the
/// folder and agent its tab had.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn detach_terminal(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
    profile: Profile,
    cols: u32,
    rows: u32,
    bounds: Option<Bounds>,
    restore: Option<WindowState>,
) -> Result<()> {
    if restore.as_ref().is_some_and(|r| !r.valid()) {
        return Err(Msg::NATIVE_NAMED_WORKSPACES_INVALID.into());
    }
    let c = state.connections.control(&id)?;
    c.broker.check(window.label())?;
    state.connections.terminal_ready(&id)?;
    if !(2..=1000).contains(&cols) || !(1..=500).contains(&rows) {
        return Err(Msg::NATIVE_WINDOWS_TERMINAL_SIZE_ERROR.into());
    }
    let label = format!("terminal-{id}");
    if app.get_webview_window(&label).is_some() {
        return Err(Msg::NATIVE_WINDOWS_WINDOW_IS_ALREADY_DETACHED.into());
    }
    state.detached.lock().unwrap().insert(
        id.clone(),
        Detached {
            id: id.clone(),
            profile: profile.clone(),
            cols,
            rows,
            restore,
        },
    );
    let url = format!("index.html?detached={id}");
    if let Err(error) = open_window(&app, &label, url, &profile.name, bounds) {
        state.detached.lock().unwrap().remove(&id);
        return Err(error);
    }
    Ok(())
}
/// Opens a window of its own for one tab: a terminal, or an agent chat (AC.4). Linux has no
/// window options of its own here; it takes Tauri's defaults. `bounds` puts a restored window back
/// where it was, when that place is still on a screen.
pub fn open_window(
    app: &tauri::AppHandle,
    label: &str,
    url: String,
    title: &str,
    bounds: Option<Bounds>,
) -> Result<()> {
    let (size, at) = place(app, bounds);
    let builder = tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::App(url.into()))
        .title(format!("{title} — DachsTerm"))
        .transparent(true)
        .inner_size(size.0, size.1)
        .min_inner_size(560.0, 480.0);
    let builder = match at {
        Some((x, y)) => builder.position(x, y),
        None => builder,
    };
    // The page draws one title bar, as in the main window (tauri.windows/macos.conf.json).
    #[cfg(windows)]
    let builder = builder.decorations(false);
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    // WebView2 requires the same environment options for windows sharing a user data folder.
    #[cfg(windows)]
    let builder = {
        let config = &app.config().app.windows[0];
        let builder = if let Some(path) = &config.data_directory {
            builder.data_directory(path.clone())
        } else {
            builder
        };
        if let Some(args) = &config.additional_browser_args {
            builder.additional_browser_args(args)
        } else {
            builder
        }
    };
    // Test runs keep every window out of the person's way (debug builds only), and their windows
    // share one web store.
    #[cfg(all(debug_assertions, target_os = "macos"))]
    let builder = match app.config().app.windows[0].data_store_identifier {
        Some(store) => builder.data_store_identifier(store),
        None => builder,
    }
    .focused(crate::test_channel::port().is_none());
    let result = builder.build();
    #[cfg(all(debug_assertions, target_os = "macos"))]
    if let (Ok(window), Some(_)) = (&result, crate::test_channel::port()) {
        crate::test_channel::prepare(window);
    }
    result.map(|_| ()).map_err(|error| {
        Msg::NATIVE_WINDOWS_CANNOT_OPEN_A_STANDALONE_WINDOW.format(&[("error", &error)])
    })
}

#[tauri::command]
pub fn window_glass(window: tauri::WebviewWindow, enabled: bool) -> tauri::Result<()> {
    use tauri::window::{Effect, EffectsBuilder};
    // Tauri selects the supported material for the current OS, including the pre-26 Mac fallback.
    window.set_effects(enabled.then(|| {
        EffectsBuilder::new()
            .effects([Effect::LiquidGlassRegular, Effect::Sidebar, Effect::Acrylic])
            .interactive(true)
            .build()
    }))
}

#[tauri::command]
pub fn detached_info(
    window: tauri::WebviewWindow,
    state: State<AppState>,
    id: String,
) -> Result<Detached> {
    if window.label() != format!("terminal-{id}") {
        return Err(Msg::NATIVE_WINDOWS_INVALID_WINDOW.into());
    }
    state
        .detached
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or(Msg::NATIVE_WINDOWS_NO_WINDOW_TRANSFER_INFORMATION.into())
}
#[tauri::command]
pub fn attach_terminal(
    window: tauri::WebviewWindow,
    state: State<AppState>,
    id: String,
    on_event: Channel<Event>,
) -> Result<()> {
    if window.label() != format!("terminal-{id}") {
        return Err(Msg::NATIVE_WINDOWS_INVALID_WINDOW.into());
    }
    state.connections.control(&id)?.broker.attach(
        window.label().into(),
        Arc::new(move |e| {
            on_event
                .send(e)
                .map_err(|_| Msg::NATIVE_WINDOWS_WINDOW_SUBSCRIPTION_ENDED.into())
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_window_is_told_without_the_broker_locked() {
        let broker = Arc::new(std::sync::OnceLock::<Arc<Broker>>::new());
        let inside = broker.clone();
        // A sink that asks the broker something, as a window answering an event would.
        let sink: Sink = Arc::new(move |_| inside.get().unwrap().check("main"));
        broker.set(Arc::new(Broker::new(sink))).ok().unwrap();
        let (done, finished) = std::sync::mpsc::channel();
        let sender = broker.get().unwrap().clone();
        std::thread::spawn(move || {
            done.send(sender.send(Event::Data {
                seq: 1,
                bytes: vec![1],
            }))
        });
        let sent = finished.recv_timeout(std::time::Duration::from_secs(5));
        assert!(sent.expect("the send deadlocked on the broker").is_ok());
    }
    #[test]
    fn handoff_replays_once_and_revokes_previous_writer() {
        let old = Arc::new(Mutex::new(Vec::new()));
        let a = old.clone();
        let broker = Broker::new(Arc::new(move |event| {
            if let Event::Data { seq, .. } = event {
                a.lock().unwrap().push(seq);
            }
            Ok(())
        }));
        broker
            .send(Event::Data {
                seq: 1,
                bytes: vec![1],
            })
            .unwrap();
        let new = Arc::new(Mutex::new(Vec::new()));
        let b = new.clone();
        broker
            .attach(
                "terminal-1".into(),
                Arc::new(move |event| {
                    if let Event::Data { seq, .. } = event {
                        b.lock().unwrap().push(seq);
                    }
                    Ok(())
                }),
            )
            .unwrap();
        broker
            .send(Event::Data {
                seq: 2,
                bytes: vec![2],
            })
            .unwrap();
        assert_eq!(*old.lock().unwrap(), vec![1]);
        assert_eq!(*new.lock().unwrap(), vec![1, 2]);
        assert!(broker.check("main").is_err());
        assert!(broker.check("terminal-1").is_ok());
    }

    /// A platform file replaces the whole window list, so it must repeat the main window as is.
    #[test]
    fn platform_window_config_only_changes_the_title_bar() {
        let window = |text: &str| -> serde_json::Map<String, serde_json::Value> {
            let config: serde_json::Value = serde_json::from_str(text).unwrap();
            config["app"]["windows"][0].as_object().unwrap().clone()
        };
        let base = window(include_str!("../tauri.conf.json"));
        for (text, own) in [
            (
                include_str!("../tauri.windows.conf.json"),
                &["decorations"][..],
            ),
            (
                include_str!("../tauri.macos.conf.json"),
                &["titleBarStyle", "hiddenTitle"][..],
            ),
        ] {
            let mut platform = window(text);
            for key in own {
                assert!(platform.remove(*key).is_some(), "{key} must be set");
            }
            assert_eq!(platform, base);
        }
    }
}

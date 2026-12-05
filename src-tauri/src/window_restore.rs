//! Independent terminal windows in the last work (AW.12). A window's page reports its tab's folder
//! and agent here as they change, since only that page holds its terminal; the main window, which
//! owns the last work, reads them back with each window's place on screen.
use crate::{
    AppState,
    storage::{
        Result,
        named_workspaces::{Agent, Bounds, check_agent},
    },
    ui_text::MessageKey as Msg,
};
use serde::{Deserialize, Serialize};
use tauri::{Manager, State};

const MIN_SIZE: (f64, f64) = (560.0, 480.0);
const MAX_SIZE: (f64, f64) = (3840.0, 2160.0);
const DEFAULT_SIZE: (f64, f64) = (1000.0, 700.0);

/// What a window's tab opens with again: never a command or output, as in a saved workspace.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WindowState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<Agent>,
}

impl WindowState {
    pub fn valid(&self) -> bool {
        let folder = self
            .folder
            .iter()
            .all(|f| !f.is_empty() && f.len() <= 4096 && !f.chars().any(char::is_control));
        folder && self.agent.iter().all(check_agent)
    }
}

/// An independent window as the last work keeps it.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetachedWindow {
    pub profile_id: String,
    pub label: String,
    #[serde(flatten)]
    pub state: WindowState,
    /// None while the window is minimized, whose place says nothing about where it shows.
    pub bounds: Option<Bounds>,
}

/// The size a window opens at, and its place when that is still on one of the screens.
pub fn place(app: &tauri::AppHandle, bounds: Option<Bounds>) -> ((f64, f64), Option<(f64, f64)>) {
    let Some(b) = bounds else {
        return (DEFAULT_SIZE, None);
    };
    let size = (
        b.width.clamp(MIN_SIZE.0, MAX_SIZE.0),
        b.height.clamp(MIN_SIZE.1, MAX_SIZE.1),
    );
    let screens: Vec<Bounds> = app
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let scale = m.scale_factor();
            let at = m.position().to_logical::<f64>(scale);
            let size = m.size().to_logical::<f64>(scale);
            Bounds {
                x: at.x,
                y: at.y,
                width: size.width,
                height: size.height,
            }
        })
        .collect();
    (size, on_screen(&screens, b).then_some((b.x, b.y)))
}

/// Whether a window's title bar would be on a screen: a screen since removed must not leave the
/// window where nobody can reach it.
pub fn on_screen(screens: &[Bounds], b: Bounds) -> bool {
    let (x, y) = (b.x + 40.0, b.y + 10.0);
    screens
        .iter()
        .any(|s| x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height)
}

/// The window of terminal `id` reports what its tab would open with again.
#[tauri::command]
pub fn detached_report(
    window: tauri::WebviewWindow,
    state: State<AppState>,
    id: String,
    report: WindowState,
) -> Result<()> {
    if window.label() != format!("terminal-{id}") {
        return Err(Msg::NATIVE_WINDOWS_INVALID_WINDOW.into());
    }
    if !report.valid() {
        return Err(Msg::NATIVE_NAMED_WORKSPACES_INVALID.into());
    }
    if let Some(entry) = state.detached.lock().unwrap().get_mut(&id) {
        entry.restore = Some(report);
    }
    Ok(())
}

/// The open terminal windows with their places, for the main window's last work.
#[tauri::command]
pub fn detached_windows(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<AppState>,
) -> Result<Vec<DetachedWindow>> {
    if window.label() != "main" {
        return Err(Msg::NATIVE_WINDOWS_INVALID_WINDOW.into());
    }
    let entries: Vec<_> = state.detached.lock().unwrap().values().cloned().collect();
    let mut list = Vec::new();
    for entry in entries {
        let Some(open) = app.get_webview_window(&format!("terminal-{}", entry.id)) else {
            continue;
        };
        let bounds = (!open.is_minimized().unwrap_or(false))
            .then(|| {
                let scale = open.scale_factor().ok()?;
                let at = open.outer_position().ok()?.to_logical::<f64>(scale);
                let size = open.inner_size().ok()?.to_logical::<f64>(scale);
                Some(Bounds {
                    x: at.x,
                    y: at.y,
                    width: size.width,
                    height: size.height,
                })
            })
            .flatten();
        list.push(DetachedWindow {
            profile_id: entry.profile.id.clone(),
            label: entry.profile.name.clone(),
            state: entry.restore.unwrap_or_default(),
            bounds,
        });
    }
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_returns_only_to_a_screen_that_is_still_there() {
        let screens = [
            Bounds {
                x: 0.0,
                y: 0.0,
                width: 1920.0,
                height: 1080.0,
            },
            Bounds {
                x: 1920.0,
                y: 0.0,
                width: 1280.0,
                height: 1024.0,
            },
        ];
        let at = |x, y| Bounds {
            x,
            y,
            width: 900.0,
            height: 600.0,
        };
        assert!(on_screen(&screens, at(100.0, 100.0)));
        assert!(on_screen(&screens, at(2000.0, 50.0)));
        assert!(!on_screen(&screens, at(3300.0, 50.0)));
        assert!(!on_screen(&screens, at(-2000.0, 0.0)));
        assert!(!on_screen(&[], at(100.0, 100.0)));
    }

    #[test]
    fn a_report_holds_a_folder_and_an_agent_only() {
        let report: WindowState = serde_json::from_value(serde_json::json!({
            "folder": "/srv/app",
            "agent": { "program": "claude", "session": "0b6c1f2e-8d3a-4c5b-9e7f-1a2b3c4d5e6f" }
        }))
        .unwrap();
        assert!(report.valid());
        assert!(
            serde_json::from_value::<WindowState>(serde_json::json!({ "command": "claude" }))
                .is_err()
        );
        let bad = WindowState {
            folder: Some("/a\nrm -rf /".into()),
            agent: None,
        };
        assert!(!bad.valid());
    }
}

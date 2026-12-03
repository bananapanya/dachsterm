//! What the tunnel window asks: the saved tunnel list and the tunnels running now.
use super::{Config, Status};
use crate::ui_text::MessageKey as Msg;
use crate::{AppState, blocking::blocking, storage::Result};
use tauri::State;

#[tauri::command]
pub async fn tunnel_configs(app: tauri::AppHandle) -> Result<Vec<Config>> {
    blocking(app, |state| state.store.tunnel_configs()).await
}
#[tauri::command]
pub async fn tunnel_save(app: tauri::AppHandle, configs: Vec<Config>) -> Result<()> {
    blocking(app, move |state| save_tunnels(state, configs)).await
}
fn save_tunnels(state: &AppState, configs: Vec<Config>) -> Result<()> {
    let _guard = state.mutation.lock().unwrap();
    if configs.len() > 128 {
        return Err(Msg::NATIVE_SETTINGS_TUNNEL_SETTINGS_CAN_STORE_UP.into());
    }
    let mut ids = std::collections::HashSet::new();
    for c in &configs {
        c.validate()?;
        state.store.profile(&c.profile_id)?;
        if !ids.insert(&c.id) {
            return Err(Msg::NATIVE_SETTINGS_DUPLICATE_TUNNEL_ID.into());
        }
    }
    crate::maintenance::snapshot(&state.store, &state.directory)?;
    state.store.set_setting(
        "tunnels",
        &serde_json::to_string(&configs)
            .map_err(|_| Msg::NATIVE_SETTINGS_SETTINGS_SERIALIZATION_FAILED.text())?,
    )
}
#[tauri::command]
pub async fn tunnel_start(
    state: State<'_, AppState>,
    id: String,
    config: Config,
) -> Result<String> {
    if state.connections.control(&id)?.profile.id != config.profile_id {
        return Err(Msg::NATIVE_SETTINGS_MISMATCHED_TUNNEL_SESSION_TARGET.into());
    }
    state
        .tunnels
        .start(state.connections.clone(), id, config)
        .await
}
#[tauri::command]
pub fn tunnel_stop(state: State<AppState>, id: String) {
    state.tunnels.stop(&id)
}
#[tauri::command]
pub fn tunnel_list(state: State<AppState>) -> Vec<Status> {
    state.tunnels.list()
}

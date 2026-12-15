//! What the app does once at startup before the first window loads: opening the data folder and
//! its stores, recovering interrupted transfers and edits, and registering the shared state.
use crate::{
    AppState, agent_channel, agent_monitor, archive_view, desktop_files, editor, file_search,
    git_blame, git_config, kube, maintenance, resources, sftp, ssh, storage, ui_text, updates,
    vault,
};
use std::sync::{Arc, atomic::AtomicBool};
use tauri::Manager;

pub(crate) fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(all(debug_assertions, target_os = "macos"))]
    crate::test_channel::open_main(app.handle())?;
    let directory = app.path().app_data_dir()?;
    // Integration tests isolate all local state; release builds ignore this variable.
    #[cfg(debug_assertions)]
    let directory = std::env::var_os("DACHSTERM_TEST_DATA_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or(directory);
    std::fs::create_dir_all(&directory)?;
    let instance_lock = maintenance::instance_lock(&directory).map_err(std::io::Error::other)?;
    let mut known_hosts = vec![directory.join("known_hosts")];
    if let Some(home) = dirs::home_dir() {
        known_hosts.push(home.join(".ssh/known_hosts"));
    }
    let store = Arc::new(
        storage::Store::open(&directory.join("sessions.sqlite3")).map_err(std::io::Error::other)?,
    );
    ui_text::load_locale(&store);
    #[cfg(target_os = "macos")]
    {
        app.set_menu(crate::macos_menu::build(app.handle())?)?;
        app.on_menu_event(crate::macos_menu::on_event);
    }
    git_config::program::load(&store);
    let transfers = Arc::new(sftp::Transfers::default());
    transfers
        .recover(store.clone())
        .map_err(std::io::Error::other)?;
    if let Ok(value) = store.setting("window")
        && let Ok(size) = serde_json::from_str::<(f64, f64)>(&value)
        && (560.0..=3840.0).contains(&size.0)
        && (480.0..=2160.0).contains(&size.1)
        && let Some(window) = app.get_webview_window("main")
    {
        let _ = window.set_size(tauri::LogicalSize::new(size.0, size.1));
    }
    let connections = Arc::new(ssh::Connections::default());
    let editors = Arc::new(editor::Editors::default());
    editors.recover(&directory.join("edits"));
    desktop_files::clear_fetched(&directory);
    {
        let editors = editors.clone();
        let connections = connections.clone();
        tauri::async_runtime::spawn(async move {
            editors.watch(connections);
        });
    }
    let vault = Arc::new(vault::Vault::default());
    {
        let vault = vault.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                vault.expire();
            }
        });
    }
    app.manage(updates::Updates::default());
    app.manage(kube::Slots::default());
    app.manage(kube::WatchSlots::default());
    app.manage(kube::AiTargets::default());
    app.manage(kube::LogSearches::default());
    app.manage(kube::PortForwards::default());
    app.manage(archive_view::Scans::default());
    app.manage(file_search::Searches::default());
    app.manage(git_blame::Blames::default());
    app.manage(agent_monitor::AgentMonitors::default());
    app.manage(agent_channel::AgentChannel::new(app.handle().clone()));
    app.manage(resources::Sampler::default());
    app.manage(AppState {
        api_runtime: Default::default(),
        instance_lock,
        locals: Arc::default(),
        kube_terminals: Arc::default(),
        file_clipboard: Default::default(),
        broadcast: Default::default(),
        vault,
        detached: Default::default(),
        monitors: Arc::default(),
        tunnels: Arc::default(),
        transfers,
        editors,
        drag_outs: Default::default(),
        directory,
        store,
        connections,
        chats: Arc::default(),
        known_hosts,
        mutation: std::sync::Mutex::new(()),
        closing: AtomicBool::new(false),
    });
    #[cfg(windows)]
    crate::webview_runtime::warn_if_outdated();
    #[cfg(all(debug_assertions, target_os = "macos"))]
    if let Some(port) = crate::test_channel::port() {
        crate::test_channel::start(app.handle(), port);
    }
    Ok(())
}

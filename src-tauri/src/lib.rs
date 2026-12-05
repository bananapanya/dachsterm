use crate::ui_text::MessageKey as Msg;
pub mod agent_channel;
mod agent_filter;
pub mod agent_forward;
pub mod agent_keys;
mod agent_monitor;
mod agent_relay;
mod approval;
pub mod archive;
pub mod archive_view;
mod blocking;
pub mod broadcast;
mod chat;
mod commands;
mod config_includes;
mod connection_ready;
pub mod credential_helper;
pub mod credentials;
mod desktop_bridge;
mod desktop_files;
pub mod editor;
mod editor_launch;
mod editor_location;
pub mod encoding;
mod failure;
pub mod file_opener;
pub mod file_ops;
mod file_read;
pub mod file_search;
mod file_write;
pub mod ftp;
pub mod git_apply;
pub mod git_blame;
pub mod git_config;
pub mod git_credential;
pub mod git_diff;
pub mod git_graph;
pub mod git_history;
pub mod git_lists;
pub mod git_run;
pub mod git_status;
pub mod git_worktrees;
mod highlights;
pub mod hostkeys;
pub mod inband;
pub mod key_install;
pub mod kube;
pub mod local;
mod local_agent;
mod local_files;
mod local_links;
mod local_start;
mod local_tab_agents;
mod login_only;
#[cfg(target_os = "macos")]
mod login_path;
#[cfg(target_os = "macos")]
mod macos_menu;
mod maintenance;
pub mod monitoring;
mod named_workspaces;
pub mod net_tools;
mod notification_permission;
mod prompt_files;
mod prompt_local;
mod remote_exec;
mod remote_name;
mod remote_ports;
pub mod resources;
pub mod routes;
mod rsa_auth;
pub mod serial;
mod server_admin;
pub mod session_log;
mod session_management;
mod session_transfer;
mod settings;
pub mod sftp;
mod shell_probe;
pub mod snippets;
pub mod source;
pub mod ssh;
mod ssh_auth;
mod ssh_cert;
pub mod ssh_keygen;
pub mod ssh_keys;
mod stops;
pub mod storage;
pub mod telnet;
mod terminal_output;
pub mod terminal_start;
#[cfg(all(debug_assertions, target_os = "macos"))]
mod test_channel;
pub mod transfer_queue;
pub mod tunnels;
pub mod ui_text;
mod updates;
pub mod vault;
#[cfg(windows)]
mod webview_runtime;
mod window_restore;
pub mod windows;
mod workspace;
mod x11;
use std::{
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::Manager;
pub struct AppState {
    pub instance_lock: std::fs::File,
    pub locals: Arc<local::Locals>,
    pub kube_terminals: Arc<kube::terminal::Terminals>,
    pub file_clipboard: std::sync::Mutex<Option<file_ops::Clipboard>>,
    pub broadcast: broadcast::Broadcast,
    pub vault: Arc<vault::Vault>,
    pub detached: std::sync::Mutex<std::collections::HashMap<String, windows::Detached>>,
    pub monitors: Arc<monitoring::Monitors>,
    pub tunnels: Arc<tunnels::Tunnels>,
    pub transfers: Arc<sftp::Transfers>,
    pub editors: Arc<editor::Editors>,
    pub drag_outs: desktop_files::DragOuts,
    pub directory: PathBuf,
    pub store: Arc<storage::Store>,
    pub connections: Arc<ssh::Connections>,
    pub chats: Arc<chat::Chats>,
    pub known_hosts: Vec<PathBuf>,
    pub mutation: std::sync::Mutex<()>,
    pub closing: AtomicBool,
}
/// Closes every connection and terminal and saves the session logs, before the app quits or an
/// update replaces it. The caller sets `AppState::closing` first, so this runs once.
async fn finish_sessions(app: tauri::AppHandle) {
    agent_channel::finish(&app).await;
    let state = app.state::<AppState>();
    state.kube_terminals.shutdown();
    app.state::<file_search::Searches>().cancel_all();
    app.state::<git_blame::Blames>().cancel_all();
    state.locals.shutdown();
    state.connections.shutdown();
    let forwards = app.state::<kube::PortForwards>().inner().clone();
    forwards.shutdown();
    let connections = state.connections.clone();
    let kube_terminals = state.kube_terminals.clone();
    let _ = tokio::time::timeout(std::time::Duration::from_secs(3), async {
        while !connections.entries.lock().unwrap().is_empty()
            || !kube_terminals.is_empty()
            || !forwards.is_empty()
        {
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    })
    .await;
    let logs = connections.logs.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        if !logs.shutdown() {
            rfd::MessageDialog::new()
                .set_title(Msg::NATIVE_LIB_SESSION_LOG_STORAGE_TIMEOUT.text())
                .set_description(Msg::NATIVE_LIB_LOG_STORAGE_DID_NOT_COMPLETE.text())
                .set_level(rfd::MessageLevel::Warning)
                .show();
        }
    })
    .await;
}
pub fn run() {
    #[cfg(target_os = "macos")]
    login_path::apply();
    let context = tauri::generate_context!();
    #[cfg(debug_assertions)]
    let context = {
        let mut context = context;
        if let Some(directory) = std::env::var_os("DACHSTERM_TEST_DATA_DIR") {
            context.config_mut().app.windows[0].data_directory =
                Some(PathBuf::from(directory).join("webview"));
            if let Ok(port) = std::env::var("DACHSTERM_TEST_CDP_PORT")
                .unwrap_or_default()
                .parse::<u16>()
            {
                context.config_mut().app.windows[0].additional_browser_args = Some(format!(
                    "--remote-debugging-port={port} --remote-debugging-address=127.0.0.1"
                ));
            }
            // The test channel's window must not take focus from the person at the Mac.
            #[cfg(target_os = "macos")]
            if test_channel::port().is_some() {
                context.config_mut().app.windows[0].focus = false;
            }
        }
        context
    };
    let builder = tauri::Builder::default();
    #[cfg(all(debug_assertions, target_os = "macos"))]
    let builder = builder.activate_ignoring_other_apps(test_channel::port().is_none());
    let app = builder
        // Only desktop_bridge uses this. The webview gets no notification permission.
        .plugin(tauri_plugin_notification::init())
        // Only `updates` uses this. The webview gets none of its commands.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let directory = app.path().app_data_dir()?;
            // Integration tests isolate all local state; release builds ignore this variable.
            #[cfg(debug_assertions)]
            let directory = std::env::var_os("DACHSTERM_TEST_DATA_DIR")
                .map(PathBuf::from)
                .unwrap_or(directory);
            std::fs::create_dir_all(&directory)?;
            let instance_lock =
                maintenance::instance_lock(&directory).map_err(std::io::Error::other)?;
            let mut known_hosts = vec![directory.join("known_hosts")];
            if let Some(home) = dirs::home_dir() {
                known_hosts.push(home.join(".ssh/known_hosts"));
            }
            let store = Arc::new(
                storage::Store::open(&directory.join("sessions.sqlite3"))
                    .map_err(std::io::Error::other)?,
            );
            ui_text::load_locale(&store);
            #[cfg(target_os = "macos")]
            app.set_menu(macos_menu::build(app.handle())?)?;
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
            webview_runtime::warn_if_outdated();
            #[cfg(all(debug_assertions, target_os = "macos"))]
            if let Some(port) = test_channel::port() {
                test_channel::start(app.handle(), port);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ui_text::ui_set_locale,
            session_log::commands::log_status,
            session_log::commands::log_pick,
            session_log::commands::log_start,
            session_log::commands::log_action,
            session_log::commands::log_auto,
            session_log::commands::log_auto_get,
            maintenance::recovery_list,
            maintenance::recovery_create,
            maintenance::recovery_restore,
            maintenance::diagnostics_export,
            kube::terminal::kube_terminal_open,
            kube::terminal::kube_terminal_input,
            kube::terminal::kube_terminal_resize,
            kube::terminal::kube_terminal_ack,
            kube::terminal::kube_terminal_close,
            local::local_targets,
            local::local_open,
            local::local_input,
            local::local_resize,
            local::local_ack,
            local::local_close,
            local_files::local_files_home,
            local_files::local_files_list,
            local_files::local_files_change,
            local_files::local_files_batch,
            local_files::local_files_download,
            local_files::local_file_pick,
            local_files::local_files_edit,
            local_files::local_files_open_default,
            desktop_files::files_drag_prepare,
            desktop_files::files_drag_out,
            desktop_files::files_reveal,
            file_read::file_read,
            file_write::file_write,
            shell_probe::terminal_supports_directory_hook,
            desktop_bridge::clipboard_write_text,
            desktop_bridge::url_open,
            desktop_bridge::notification_show,
            notification_permission::notification_permission,
            notification_permission::notification_permission_request,
            notification_permission::notification_settings_open,
            prompt_files::prompt_clipboard_inspect,
            prompt_files::prompt_clipboard_image,
            prompt_local::prompt_clipboard_save,
            prompt_files::prompt_files_inspect,
            prompt_files::prompt_files_upload,
            remote_ports::remote_ports,
            server_admin::server_inspect,
            terminal_start::tmux_current_path,
            git_status::git_status,
            git_status::local::local_git_status,
            git_status::view::git_view,
            git_apply::git_apply,
            git_lists::git_stash_list,
            git_lists::git_tag_list,
            git_worktrees::git_worktree_list,
            git_worktrees::git_worktree_check,
            git_config::git_config_read,
            git_config::git_config_preview,
            git_config::git_config_write,
            git_config::program::git_program_info,
            git_config::program::git_program_pick,
            git_config::program::git_program_set,
            git_graph::git_graph,
            git_graph::git_commit_detail,
            git_blame::git_blame,
            git_blame::git_blame_cancel,
            git_history::git_file_log,
            git_diff::git_refs,
            git_diff::sides::git_file_diff,
            git_diff::git_diff_files,
            git_diff::git_diff_file,
            kube::kube_detect,
            kube::kube_save,
            kube::kube_snapshot,
            kube::kube_detail,
            kube::kube_object_detail,
            kube::kube_ingress,
            kube::kube_logs,
            kube::kube_log_search,
            kube::kube_log_stream,
            kube::kube_log_cancel,
            kube::kube_terminal_probe,
            kube::kube_metrics,
            kube::kube_probe,
            kube::kube_ai,
            kube::kube_operate_mode,
            kube::kube_set_operate_mode,
            kube::kube_action,
            kube::port_forward::kube_port_forward_start,
            kube::port_forward::kube_port_forward_stop,
            kube::forward_ports::kube_port_forward_ports,
            agent_keys::agent_sign_reply,
            local_agent::settings::local_agent_settings,
            local_agent::settings::local_agent_save,
            ssh_keys::ssh_key_info,
            ssh_keygen::ssh_key_defaults,
            ssh_keygen::ssh_key_pick_folder,
            ssh_keygen::ssh_key_generate,
            key_install::ssh_key_install,
            git_credential::commands::git_credential_reply,
            git_credential::commands::git_credential_shell,
            git_credential::commands::git_credentials_saved,
            git_credential::commands::git_credential_forget,
            named_workspaces::named_workspace_list,
            named_workspaces::named_workspace_get,
            named_workspaces::named_workspace_save,
            named_workspaces::named_workspace_delete,
            named_workspaces::last_work_get,
            named_workspaces::last_work_mark,
            named_workspaces::last_work_save,
            broadcast::broadcast_status,
            broadcast::broadcast_set,
            vault::vault_status,
            vault::vault_action,
            vault::vault_lock,
            updates::update_status,
            updates::update_auto_set,
            updates::update_check,
            updates::update_install,
            tunnels::commands::tunnel_configs,
            tunnels::commands::tunnel_save,
            tunnels::commands::tunnel_start,
            tunnels::commands::tunnel_stop,
            tunnels::commands::tunnel_list,
            settings::config_export,
            session_transfer::detect::config_preview,
            session_transfer::detect::config_detect,
            session_transfer::detect::config_preview_found,
            config_includes::config_include_preview,
            session_transfer::approval::config_apply,
            monitoring::monitor_get,
            monitoring::monitor_configure,
            resources::app_resources,
            local_tab_agents::local_tab_agents,
            agent_monitor::agent_monitor_poll,
            agent_monitor::usage_watch::agent_monitor_usage,
            agent_monitor::statusline_setup::agent_monitor_statusline_status,
            agent_monitor::statusline_setup::agent_monitor_statusline_install,
            agent_monitor::statusline_setup::agent_monitor_statusline_uninstall,
            agent_monitor::hook_setup::agent_hooks_status,
            agent_monitor::hook_setup::agent_hooks_install,
            agent_monitor::hook_setup::agent_hooks_uninstall,
            agent_monitor::hook_setup::agent_hooks_machines,
            agent_monitor::hook_setup::agent_hooks_launch,
            agent_channel::commands::agent_channel_join,
            agent_channel::commands::agent_channel_leave,
            agent_channel::commands::agent_channel_state,
            agent_channel::commands::agent_channel_resume,
            agent_channel::commands::agent_channel_input,
            agent_monitor::session_scope::agent_session_changes,
            session_management::session_templates,
            session_management::template_save,
            session_management::session_batch,
            session_management::group_update,
            commands::sessions,
            commands::save_session,
            commands::delete_session,
            commands::duplicate_session,
            commands::save_group,
            commands::connect,
            commands::disconnect,
            commands::trust_host,
            commands::auth_reply,
            net_tools::net_connect,
            net_tools::net_disconnect,
            chat::chat_open,
            chat::chat_start,
            chat::chat_attach,
            chat::chat_disconnect,
            chat::chat_start_local,
            chat::chat_send,
            chat::chat_interrupt,
            chat::chat_context,
            chat::chat_set_model,
            chat::chat_set_effort,
            chat::chat_set_mode,
            chat::chat_usage,
            chat::chat_set_ultracode,
            chat::chat_answer,
            chat::attach::chat_clipboard_local,
            chat::attach::chat_pick_files,
            chat::chat_close,
            chat::history::chat_history,
            chat::history::chat_forget,
            chat::history::chat_reopen,
            chat::window::chat_detach,
            chat::window::chat_detached_info,
            net_tools::net_port_check,
            net_tools::net_listeners,
            net_tools::net_service_check,
            net_tools::net_trace,
            net_tools::net_cancel,
            commands::terminal_input,
            commands::terminal_resize,
            windows::detach_terminal,
            windows::detached_info,
            window_restore::detached_report,
            window_restore::detached_windows,
            windows::attach_terminal,
            archive::archive_run,
            archive_view::archive_list,
            archive_view::archive_cancel,
            archive_view::archive_entry_read,
            archive_view::archive_entry_export,
            file_search::file_search_start,
            file_search::file_search_cancel,
            file_ops::file_batch,
            file_ops::file_clipboard,
            workspace::sftp_list,
            workspace::sftp_change,
            workspace::transfer_batch,
            workspace::transfer_control,
            workspace::transfer_items,
            workspace::transfer_pick,
            workspace::transfer_list,
            workspace::transfer_discard,
            workspace::edit_close,
            workspace::edit_start,
            workspace::edit_open_default,
            workspace::edit_mode,
            workspace::editor_list,
            workspace::editor_pick,
            workspace::edit_list,
            workspace::edit_resolve,
            workspace::edit_session_auto,
            snippets::snippet_list,
            snippets::snippet_save,
            snippets::snippet_send,
            highlights::highlight_rules,
            highlights::highlight_rules_save,
            serial::serial_ports,
            serial::terminal_send_break,
            inband::inband_transfer_answer,
            commands::terminal_ack
        ])
        .build(context);
    let app = match app {
        Ok(app) => app,
        Err(_) => {
            rfd::MessageDialog::new()
                .set_title(Msg::NATIVE_LIB_DACHSTERM_STARTUP_FAILED.text())
                .set_description(Msg::NATIVE_LIB_UNABLE_TO_START_THE_APP.text())
                .set_level(rfd::MessageLevel::Error)
                .show();
            std::process::exit(1);
        }
    };
    app.run(|app, event| {
        if let tauri::RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::CloseRequested { .. },
            ..
        } = &event
            && label == "main"
            && let Some(window) = app.get_webview_window(label)
            && let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor())
        {
            let logical = size.to_logical::<f64>(scale);
            if let Ok(value) = serde_json::to_string(&(logical.width, logical.height)) {
                let _ = app.state::<AppState>().store.set_setting("window", &value);
            }
        }

        if let tauri::RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::Destroyed,
            ..
        } = &event
            && let Some(id) = label.strip_prefix("terminal-")
        {
            let state = app.state::<AppState>();
            if let Ok(c) = state.connections.control(id) {
                let _ = c.stop.send(true);
            }
            state.detached.lock().unwrap().remove(id);
        }
        if let tauri::RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::Destroyed,
            ..
        } = &event
            && let Some(id) = chat::window::of_window(label)
        {
            chat::window::closed(app, id.to_string());
        }

        if let tauri::RunEvent::ExitRequested { api, .. } = event {
            let state = app.state::<AppState>();
            if !state.closing.swap(true, Ordering::SeqCst) {
                api.prevent_exit();
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    finish_sessions(app.clone()).await;
                    app.exit(0);
                });
            }
        } else if let tauri::RunEvent::Exit = event {
            app.state::<AppState>().locals.shutdown();
            app.state::<AppState>().chats.shutdown();
            app.state::<AppState>().connections.shutdown();
            desktop_files::clear_fetched(&app.state::<AppState>().directory);
        }
    });
}

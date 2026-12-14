use crate::ui_text::MessageKey as Msg;
use crate::ui_text::MessageKey;
use crate::{
    AppState,
    blocking::blocking,
    ssh::{Event, Input},
    storage::{Profile, Result, Snapshot},
};
use std::sync::Arc;
use tauri::{Manager, State, ipc::Channel};
use uuid::Uuid;
use zeroize::Zeroizing;

#[tauri::command]
pub async fn sessions(app: tauri::AppHandle) -> Result<Snapshot> {
    blocking(app, |state| {
        let _guard = state.mutation.lock().unwrap();
        let mut snapshot = state.store.list()?;
        snapshot.credential_warning = state.store.cleanup_credentials().err();
        Ok(snapshot)
    })
    .await
}
#[tauri::command]
pub async fn save_session(
    app: tauri::AppHandle,
    profile: Profile,
    secret_action: String,
    secret: Option<String>,
    proxy_secret_action: Option<String>,
    proxy_secret: Option<String>,
) -> Result<Profile> {
    let secret = secret.map(Zeroizing::new);
    let proxy_secret = proxy_secret.map(Zeroizing::new);
    blocking(app, move |state| {
        save_profile(
            state,
            profile,
            &secret_action,
            secret,
            proxy_secret_action,
            proxy_secret,
        )
    })
    .await
}
fn save_profile(
    state: &AppState,
    mut profile: Profile,
    secret_action: &str,
    secret: Option<Zeroizing<String>>,
    proxy_secret_action: Option<String>,
    proxy_secret: Option<Zeroizing<String>>,
) -> Result<Profile> {
    profile.validate()?;
    let proxy_secret = match proxy_secret_action.as_deref() {
        None | Some("keep") => None,
        Some("forget") => Some(None),
        Some("replace") => Some(Some(check_proxy_secret(&profile, proxy_secret)?)),
        Some(_) => {
            return Err(Msg::NATIVE_COMMANDS_PROXY_PASSWORD_STORAGE_METHOD_IS.into());
        }
    };
    if matches!(profile.auth.as_str(), "agent" | "interactive") && secret_action == "replace" {
        return Err(Msg::NATIVE_COMMANDS_AGENT_OR_ADDITIONAL_AUTHENTICATION_RESPONSE.into());
    }
    let _guard = state.mutation.lock().unwrap();
    if !profile.id.is_empty() {
        crate::maintenance::snapshot(&state.store, &state.directory)?;
    }
    // Detection fills this, and a form opened before that must not wipe it.
    profile.kube = if profile.id.is_empty() {
        None
    } else {
        state.store.profile(&profile.id)?.kube
    };
    let old = state.store.secret_ref(&profile.id)?;
    // A stored credential cannot silently follow a changed destination/account/key.
    if secret_action == "keep" && !profile.id.is_empty() {
        let previous = state.store.profile(&profile.id)?;
        if old.is_some() && !previous.same_endpoint(&profile) {
            return Err(Msg::NATIVE_COMMANDS_WHEN_CHANGING_THE_CONNECTION_TARGET.into());
        }
    }
    let new = match secret_action {
        "keep" => old.clone(),
        "forget" => None,
        "replace" => {
            let value = secret
                .as_ref()
                .ok_or(Msg::NATIVE_COMMANDS_ENTER_THE_AUTHENTICATION_INFORMATION_TO.text())?;
            if value.len() > 16384 {
                return Err(Msg::NATIVE_COMMANDS_AUTHENTICATION_INFORMATION_IS_TOO_LARGE.into());
            }
            let id = state.vault.save(&state.store, value)?;
            Some(id)
        }
        _ => {
            return Err(Msg::NATIVE_COMMANDS_AUTHENTICATION_INFORMATION_STORAGE_METHOD_IS.into());
        }
    };
    let result = state
        .store
        .save(profile, new)
        .and_then(|saved| match proxy_secret {
            None => Ok(saved),
            Some(None) => state.store.set_proxy_secret(&saved.id, None),
            Some(Some(value)) => {
                let reference = state.vault.save(&state.store, &value)?;
                state.store.set_proxy_secret(&saved.id, Some(&reference))
            }
        });
    // A failed OS cleanup stays journaled and is reported by the next snapshot.
    let _ = state.store.cleanup_credentials();
    result
}
/// A proxy password to store: SOCKS5 carries at most 255 bytes, and only a named account has one.
fn check_proxy_secret(
    profile: &Profile,
    value: Option<Zeroizing<String>>,
) -> Result<Zeroizing<String>> {
    let proxy =
        (profile.proxy.as_ref()).ok_or(Msg::NATIVE_COMMANDS_A_PROXY_MUST_BE_SPECIFIED.text())?;
    if proxy.endpoint().is_none_or(|e| e.username.is_empty()) {
        return Err(Msg::NATIVE_COMMANDS_A_PROXY_USERNAME_MUST_BE.into());
    }
    let value = value.ok_or(Msg::NATIVE_COMMANDS_ENTER_THE_PROXY_PASSWORD_TO.text())?;
    if value.len() > crate::storage::MAX_PROXY_FIELD {
        return Err(Msg::NATIVE_COMMANDS_PROXY_PASSWORD_MUST_BE_LESS.into());
    }
    Ok(value)
}
#[tauri::command]
pub async fn delete_session(app: tauri::AppHandle, id: String) -> Result<()> {
    blocking(app, move |state| {
        let _guard = state.mutation.lock().unwrap();
        crate::maintenance::snapshot(&state.store, &state.directory)?;
        state.store.delete(&id)?;
        // Only remove OS credentials after a committed deletion. Retry failures via the journal.
        let _ = state.store.cleanup_credentials();
        Ok(())
    })
    .await
}
#[tauri::command]
pub async fn duplicate_session(app: tauri::AppHandle, id: String) -> Result<Profile> {
    blocking(app, move |state| {
        let _guard = state.mutation.lock().unwrap();
        let mut p = state.store.profile(&id)?;
        p.id.clear();
        p.name = Msg::NATIVE_COMMANDS_COPY.format(&[("name", &p.name)]);
        state.store.save(p, None)
    })
    .await
}
#[tauri::command]
pub async fn save_group(
    app: tauri::AppHandle,
    id: Option<String>,
    name: Option<String>,
) -> Result<()> {
    blocking(app, move |state| {
        let _guard = state.mutation.lock().unwrap();
        if name.is_none() {
            crate::maintenance::snapshot(&state.store, &state.directory)?;
        }
        state.store.group(id, name)
    })
    .await
}
// Tauri passes each IPC argument separately; `launch` is the one-time start command (DX.7).
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn connect(
    app: tauri::AppHandle,
    id: String,
    profile_id: String,
    expected: Profile,
    secret: Option<String>,
    remember: Option<bool>,
    launch: Option<crate::terminal_start::Launch>,
    on_event: Channel<Event>,
) -> Result<()> {
    let secret = secret.map(Zeroizing::new);
    let state = app.state::<AppState>();
    let save_app = app.clone();
    if state.closing.load(std::sync::atomic::Ordering::SeqCst) {
        return Err(Msg::NATIVE_COMMANDS_APPLICATION_IS_CLOSING.into());
    }
    if Uuid::parse_str(&id).is_err() {
        return Err(Msg::NATIVE_COMMANDS_INVALID_CONNECTION_ID.into());
    }
    let profile = state.store.profile(&profile_id)?;
    if !profile.same_connection(&expected) {
        return Err(Msg::NATIVE_COMMANDS_THE_SAVED_CONNECTION_TARGET_HAS.into());
    }
    if let Some(launch) = &launch {
        launch.check(&profile)?;
    }
    let remember = remember.unwrap_or(false)
        && secret.is_some()
        && matches!(profile.auth.as_str(), "password" | "key");
    let original_ref = state.store.secret_ref(&profile_id)?;
    let secret = match secret {
        Some(s) if s.len() <= 16384 => s,
        Some(_) => {
            return Err(Msg::NATIVE_COMMANDS_AUTHENTICATION_INFORMATION_IS_TOO_LARGE.into());
        }
        None => saved_secret(&state, &profile_id)?.unwrap_or_default(),
    };
    let pending_secret = std::sync::Mutex::new(if remember && !secret.is_empty() {
        Some(Zeroizing::new(secret.to_string()))
    } else {
        None
    });
    let authenticated_profile = profile.clone();
    let tunnels = state.tunnels.clone();
    let connections = state.connections.clone();
    let configs = state
        .store
        .tunnel_configs()?
        .into_iter()
        .filter(|c| c.profile_id == profile_id && c.auto_start)
        .collect::<Vec<_>>();
    let tunnel_connection = id.clone();
    let route = route_secrets(&state, &profile)?;
    if let Some(launch) = launch {
        state.connections.launches.put(&id, launch);
    }
    let launch_id = id.clone();
    let started = state.connections.start_route(
        id,
        profile,
        secret,
        route,
        state.known_hosts.clone(),
        Arc::new(move |mut event| {
            if let Event::State { status, message } = &mut event {
                if status == "connected" {
                    if let Some(value) = pending_secret.lock().unwrap().take() {
                        let state = save_app.state::<AppState>();
                        let saved = (|| -> Result<()> {
                            let _guard = state.mutation.lock().unwrap();
                            let current = state.store.profile(&authenticated_profile.id)?;
                            if !current.same_login(&authenticated_profile)
                                || state.store.secret_ref(&current.id)? != original_ref
                            {
                                return Err(
                                    Msg::NATIVE_COMMANDS_CONNECTION_SESSION_OR_SAVED_PASSWORD
                                        .into(),
                                );
                            }
                            let reference = state.vault.save(&state.store, &value)?;
                            let result = state.store.save(current, Some(reference));
                            let _ = state.store.cleanup_credentials();
                            result.map(|_| ())
                        })();
                        let key = if saved.is_ok() {
                            MessageKey::SSH_SAVED
                        } else {
                            MessageKey::SSH_SAVE_FAILED
                        };
                        *message = crate::ui_text::UiText::with(key, [("detail", message.clone())]);
                    }
                } else if matches!(status.as_str(), "closed" | "error") {
                    pending_secret.lock().unwrap().take();
                }
            }
            if matches!(&event,Event::State{status,..} if status=="connected") {
                let tunnels = tunnels.clone();
                let connections = connections.clone();
                let configs = configs.clone();
                let id = tunnel_connection.clone();
                tokio::spawn(async move {
                    for config in configs {
                        let _ = tunnels.start(connections.clone(), id.clone(), config).await;
                    }
                });
            }
            on_event
                .send(event)
                .map_err(|_| Msg::NATIVE_COMMANDS_TERMINAL_SUBSCRIPTION_HAS_EXPIRED.into())
        }),
        state.store.clone(),
    );
    if started.is_err() {
        state.connections.launches.take(&launch_id);
    }
    started
}
/// The session's own secret, when one is saved.
pub(crate) fn saved_secret(state: &AppState, id: &str) -> Result<Option<Zeroizing<String>>> {
    let _guard = state.mutation.lock().unwrap();
    match state.store.secret_ref(id)? {
        Some(reference) => state.vault.get(&state.store, &reference).map(Some),
        None => Ok(None),
    }
}
/// The jump hosts on the way to a session with the secrets saved for them, and the saved password
/// of the proxy the first of them (or the session itself) connects through.
pub(crate) fn route_secrets(state: &AppState, profile: &Profile) -> Result<crate::ssh::Secrets> {
    let _guard = state.mutation.lock().unwrap();
    let mut route = crate::routes::resolve(profile, &state.store.list()?.profiles)?;
    let proxy = match route.first().and_then(|p| p.proxy.as_ref()?.secret_ref()) {
        Some(reference) => Some(state.vault.get(&state.store, reference)?),
        None => None,
    };
    route.pop();
    let hops = route
        .into_iter()
        .map(|p| {
            let secret = match state.store.secret_ref(&p.id)? {
                Some(reference) => Some(state.vault.get(&state.store, &reference)?),
                None => None,
            };
            Ok((p, secret))
        })
        .collect::<Result<_>>()?;
    Ok(crate::ssh::Secrets { hops, proxy })
}
#[tauri::command]
pub fn disconnect(app: tauri::AppHandle, state: State<AppState>, id: String) -> Result<()> {
    if let Ok(c) = state.connections.control(&id) {
        crate::agent_channel::before_disconnect(&app, &id, move || {
            let _ = c.stop.send(true);
        });
    }
    Ok(())
}
#[tauri::command]
pub fn trust_host(
    state: State<AppState>,
    id: String,
    accept: bool,
    challenge: String,
) -> Result<()> {
    let c = state.connections.control(&id)?;
    decide_trust(&c.trust, &c.trust_request, &challenge, accept)
}
fn decide_trust(
    trust: &tokio::sync::watch::Sender<Option<bool>>,
    request: &std::sync::Mutex<Option<String>>,
    challenge: &str,
    accept: bool,
) -> Result<()> {
    let mut pending = request.lock().unwrap();
    if pending.as_deref() != Some(challenge) || trust.borrow().is_some() {
        return Err(Msg::NATIVE_COMMANDS_ALREADY_PROCESSED_HOST_KEY_VERIFICATION.into());
    }
    pending.take();
    trust
        .send(Some(accept))
        .map_err(|_| Msg::NATIVE_COMMANDS_DISCONNECT.into())
}
#[cfg(test)]
mod trust_tests {
    use super::*;
    #[test]
    fn previous_hop_reply_cannot_approve_next_host() {
        let (trust, _receiver) = tokio::sync::watch::channel(None);
        let request = std::sync::Mutex::new(Some("hop-one".into()));
        decide_trust(&trust, &request, "hop-one", true).unwrap();
        assert!(decide_trust(&trust, &request, "hop-one", true).is_err());
        trust.send_replace(None);
        *request.lock().unwrap() = Some("hop-two".into());
        assert!(decide_trust(&trust, &request, "hop-one", true).is_err());
        assert_eq!(*trust.borrow(), None);
        decide_trust(&trust, &request, "hop-two", false).unwrap();
        assert_eq!(*trust.borrow(), Some(false));
    }
}
#[tauri::command]
pub fn auth_reply(
    window: tauri::WebviewWindow,
    state: State<AppState>,
    id: String,
    challenge: String,
    responses: Vec<String>,
) -> Result<()> {
    let responses = Zeroizing::new(responses);
    let control = state.connections.control(&id)?;
    control.broker.check(window.label())?;
    if Uuid::parse_str(&challenge).is_err()
        || responses.len() > 16
        || responses.iter().any(|s| s.len() > 16384)
    {
        return Err(Msg::NATIVE_COMMANDS_ERROR_IN_ADDITIONAL_AUTHENTICATION_RESPONSE.into());
    }
    control
        .auth_reply
        .try_send(crate::ssh::AuthReply {
            challenge,
            responses,
        })
        .map_err(|_| Msg::NATIVE_COMMANDS_ALREADY_RESPONDED_OR_CONNECTION_CLOSED.into())
}
#[tauri::command]
pub fn terminal_input(
    window: tauri::WebviewWindow,
    state: State<AppState>,
    id: String,
    data: String,
    group: bool,
) -> Result<()> {
    state.broadcast.send(
        &state.connections,
        &state.locals,
        &id,
        window.label(),
        &data,
        group,
    )
}
#[tauri::command]
pub fn terminal_resize(
    window: tauri::WebviewWindow,
    state: State<AppState>,
    id: String,
    cols: u32,
    rows: u32,
) -> Result<()> {
    state
        .connections
        .control(&id)?
        .broker
        .check(window.label())?;
    if !(2..=1000).contains(&cols) || !(1..=500).contains(&rows) {
        return Err(Msg::NATIVE_COMMANDS_PTY_SIZE_RANGE_ERROR.into());
    }
    state
        .connections
        .control(&id)?
        .input
        .try_send(Input::Resize(cols, rows))
        .map_err(|_| Msg::NATIVE_COMMANDS_THE_SIZE_CHANGE_QUEUE_IS.into())
}
#[tauri::command]
pub fn terminal_ack(
    window: tauri::WebviewWindow,
    state: State<AppState>,
    id: String,
    seq: u64,
) -> Result<()> {
    state
        .connections
        .control(&id)?
        .broker
        .check(window.label())?;
    state
        .connections
        .control(&id)?
        .ack
        .send_if_modified(|current| {
            if seq > *current {
                *current = seq;
                true
            } else {
                false
            }
        });
    Ok(())
}
/// engineering-rules §5: a command wraps every secret argument in `Zeroizing` before anything else,
/// so no early return leaves the plain text in memory. S.11 found `connect` returning first.
#[cfg(test)]
mod secret_argument_tests {
    const SECRETS: &[&str] = &[
        "secret",
        "password",
        "new_password",
        "passphrase",
        "proxy_secret",
    ];

    fn sources(dir: &std::path::Path, out: &mut Vec<(String, String)>) {
        for entry in std::fs::read_dir(dir).unwrap().map(Result::unwrap) {
            let path = entry.path();
            if path.is_dir() {
                sources(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let text = std::fs::read_to_string(&path).unwrap();
                out.push((path.display().to_string(), text));
            }
        }
    }

    /// Secret parameters of each command that are not wrapped by its first statements.
    fn unwrapped(source: &str) -> Vec<String> {
        let mut found = Vec::new();
        for command in source.split("#[tauri::command]").skip(1) {
            let Some(body) = command.find('{') else {
                continue;
            };
            let (signature, body) = command.split_at(body);
            let name = signature
                .split("fn ")
                .nth(1)
                .and_then(|s| s.split('(').next());
            let secrets: Vec<_> = (signature.split(['(', ',']))
                .filter_map(|param| param.trim().split_once(':'))
                .filter(|(name, ty)| SECRETS.contains(&name.trim()) && ty.contains("String"))
                .map(|(name, _)| name.trim())
                .collect();
            let first: Vec<_> = (body[1..].lines().map(str::trim))
                .filter(|l| !l.is_empty())
                .take(secrets.len())
                .collect();
            for secret in secrets {
                let wrapped = first.iter().any(|line| {
                    line.starts_with(&format!("let {secret} = ")) && line.contains("Zeroizing")
                });
                if !wrapped {
                    found.push(format!("{}({secret})", name.unwrap_or("?")));
                }
            }
        }
        found
    }

    #[test]
    fn every_command_wraps_its_secrets_before_anything_else() {
        let mut files = Vec::new();
        sources(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
            &mut files,
        );
        let found: Vec<_> = (files.iter())
            .flat_map(|(path, text)| {
                unwrapped(text)
                    .into_iter()
                    .map(move |f| format!("{path}: {f}"))
            })
            .collect();
        assert!(found.is_empty(), "{found:#?}");
    }

    #[test]
    fn an_early_return_before_the_wrap_is_found() {
        let before = "#[tauri::command]\npub async fn connect(\n    id: String,\n    secret: Option<String>,\n) -> Result<()> {\n    if id.is_empty() {\n        return Err(\"id\".into());\n    }\n    let secret = secret.map(Zeroizing::new);\n}\n";
        assert_eq!(unwrapped(before), ["connect(secret)"]);
        let after = before.replacen(
            "    if id",
            "    let secret = secret.map(Zeroizing::new);\n    if id",
            1,
        );
        assert!(unwrapped(&after).is_empty());
    }
}

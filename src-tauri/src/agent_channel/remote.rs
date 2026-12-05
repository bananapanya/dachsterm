//! A server's session in the channel. Its SSH connection forwards a port of the server's 127.0.0.1
//! to the channel (the connection's own `tcpip-forward`), and its token waits in a file only the
//! user can read, `~/.dachsterm/mcp-<member>`, so the start line names the file and never the
//! token. Nothing is installed on the server; leaving removes the forward and the file.
use super::{Core, server};
use crate::{sftp::failure, ssh::Connections, storage::Result, ui_text::MessageKey as Msg};
use russh_sftp::{
    client::SftpSession,
    protocol::{FileAttributes, OpenFlags},
};
use std::{sync::Arc, time::Duration};
use tokio::{
    io::AsyncWriteExt,
    sync::{Semaphore, mpsc, watch},
};

/// From the user's home folder on the server.
pub(crate) const FOLDER: &str = ".dachsterm";
const FORWARD_TIME: Duration = Duration::from_secs(10);
const FILE_TIME: Duration = Duration::from_secs(20);
/// Requests at once through one server's forward.
const CONNECTIONS: usize = 8;
/// Token files of sessions whose connection was lost are dead; past this age they are removed.
const STALE_SECONDS: u64 = 7 * 24 * 60 * 60;

pub(crate) type Incoming = mpsc::Receiver<russh::Channel<russh::client::Msg>>;

/// The token file's path from the home folder, as the start line reads it.
pub(crate) fn token_file(member: &str) -> String {
    format!("{FOLDER}/mcp-{member}")
}

fn stale_name(name: &str) -> bool {
    name.strip_prefix("mcp-")
        .is_some_and(|id| id.len() == 12 && id.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Forwards a server port to the channel and leaves the token there. The port, the token file and
/// the forward's incoming connections; on failure nothing is left behind.
pub(crate) async fn open(
    connections: &Arc<Connections>,
    connection: &str,
    member: &str,
    token: &str,
) -> Result<(u16, String, Incoming)> {
    let handle = connections.handle(connection)?;
    let assigned = tokio::time::timeout(FORWARD_TIME, handle.tcpip_forward("127.0.0.1", 0))
        .await
        .map_err(|_| Msg::NATIVE_AGENT_CHANNEL_FORWARD_TIMEOUT.text())?
        .map_err(|_| Msg::NATIVE_AGENT_CHANNEL_FORWARD_REJECTED.text())?;
    let port = u16::try_from(assigned)
        .ok()
        .filter(|p| *p != 0)
        .ok_or(Msg::NATIVE_AGENT_CHANNEL_FORWARD_REJECTED.text())?;
    let (tx, rx) = mpsc::channel(CONNECTIONS);
    connections
        .forwards
        .lock()
        .unwrap()
        .insert((connection.to_owned(), port), tx);
    let file = token_file(member);
    let written = tokio::time::timeout(
        FILE_TIME,
        write_token(connections, connection, &file, token),
    )
    .await
    .unwrap_or_else(|_| Err(Msg::NATIVE_AGENT_CHANNEL_TOKEN_FILE_FAILED.into()));
    if let Err(error) = written {
        undo(connections, connection, port, &file).await;
        return Err(error);
    }
    Ok((port, file, rx))
}

async fn write_token(
    connections: &Connections,
    connection: &str,
    file: &str,
    token: &str,
) -> Result<()> {
    let session = crate::sftp::open(connections, connection).await?;
    let home = session.canonicalize(".").await.map_err(failure)?;
    let home = home.trim_end_matches('/');
    let folder = format!("{home}/{FOLDER}");
    if session.symlink_metadata(&folder).await.is_err() {
        // Losing a race to another tab is fine: the check below decides.
        let _ = session.create_dir(&folder).await;
    }
    let meta = session.symlink_metadata(&folder).await.map_err(failure)?;
    if !meta.is_dir() {
        return Err(Msg::NATIVE_AGENT_CHANNEL_TOKEN_FILE_FAILED.into());
    }
    let private = |permissions| FileAttributes {
        permissions: Some(permissions),
        ..Default::default()
    };
    session
        .set_metadata(&folder, private(0o700))
        .await
        .map_err(failure)?;
    remove_stale(connections, connection, &session, &folder).await;
    let target = format!("{home}/{file}");
    let write = async {
        let mut opened = session
            .open_with_flags_and_attributes(
                &target,
                OpenFlags::WRITE | OpenFlags::CREATE | OpenFlags::EXCLUDE,
                private(0o600),
            )
            .await
            .map_err(failure)?;
        opened.write_all(token.as_bytes()).await.map_err(failure)?;
        opened.shutdown().await.map_err(failure)
    };
    let written = write.await;
    if written.is_err() {
        let _ = session.remove_file(&target).await;
    }
    written
}

/// Failing to tidy up never fails the join.
async fn remove_stale(
    connections: &Connections,
    connection: &str,
    session: &SftpSession,
    folder: &str,
) {
    let Ok(listing) = crate::sftp::list(connections, connection, folder).await else {
        return;
    };
    let now = crate::prompt_files::now();
    for entry in listing.entries {
        let old = entry
            .modified
            .is_some_and(|t| now.saturating_sub(u64::from(t)) > STALE_SECONDS);
        if !entry.directory && !entry.symlink && stale_name(&entry.name) && old {
            let _ = session
                .remove_file(format!("{folder}/{}", entry.name))
                .await;
        }
    }
}

/// Takes the forward and the token file away while the connection works.
pub(crate) async fn undo(connections: &Connections, connection: &str, port: u16, file: &str) {
    connections
        .forwards
        .lock()
        .unwrap()
        .remove(&(connection.to_owned(), port));
    let Ok(handle) = connections.handle(connection) else {
        return;
    };
    let _ = handle
        .cancel_tcpip_forward("127.0.0.1", u32::from(port))
        .await;
    if let Ok(session) = crate::sftp::open(connections, connection).await
        && let Ok(home) = session.canonicalize(".").await
    {
        let _ = session
            .remove_file(format!("{}/{file}", home.trim_end_matches('/')))
            .await;
    }
}

/// Answers the forward's connections until the member leaves or the connection ends.
pub(crate) fn serve(
    core: Arc<Core>,
    mut incoming: Incoming,
    port: u16,
    stop: watch::Receiver<bool>,
    mut disconnected: watch::Receiver<bool>,
) {
    // Owned by the member: ends when it leaves or its connection ends.
    tokio::spawn(async move {
        let slots = Arc::new(Semaphore::new(CONNECTIONS));
        let mut stopping = stop.clone();
        loop {
            tokio::select! {
                _ = stopping.wait_for(|stopped| *stopped) => return,
                _ = disconnected.wait_for(|ended| *ended) => return,
                channel = incoming.recv() => {
                    let Some(channel) = channel else { return };
                    let Ok(slot) = slots.clone().try_acquire_owned() else { continue };
                    let (core, stop) = (core.clone(), stop.clone());
                    // Owned by the forward: ends with the client, its time limits or the stop.
                    tokio::spawn(async move {
                        let _slot = slot;
                        server::serve(core, channel.into_stream(), port, stop).await;
                    });
                }
            }
        }
    });
}

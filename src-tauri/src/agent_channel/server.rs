//! The listener on this PC's 127.0.0.1, and the loop that answers one connection. The listener's
//! task owns the port and also checks every few seconds whether members' tabs are still there; it
//! ends when the channel stops it (no members left, or the app quitting).
use super::{Core, http, mcp};
use std::{net::Ipv4Addr, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    net::TcpListener,
    sync::{Semaphore, watch},
};

/// Connections open at once on the listener; more are closed at once.
const CONNECTIONS: usize = 32;
const PRUNE_EVERY: Duration = Duration::from_secs(2);

pub(crate) struct Server {
    pub port: u16,
    stop: watch::Sender<bool>,
}
impl Server {
    pub fn stop(&self) {
        self.stop.send_replace(true);
    }
}

pub(crate) async fn start(core: Arc<Core>) -> std::io::Result<Server> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let port = listener.local_addr()?.port();
    let (stop, stopped) = watch::channel(false);
    // Owned by the channel: ends when `Server::stop` is called or the server is dropped.
    tokio::spawn(accept(core, listener, port, stopped));
    Ok(Server { port, stop })
}

async fn accept(core: Arc<Core>, listener: TcpListener, port: u16, stop: watch::Receiver<bool>) {
    let mut stopping = stop.clone();
    let slots = Arc::new(Semaphore::new(CONNECTIONS));
    let mut prune = tokio::time::interval(PRUNE_EVERY);
    prune.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            _ = stopping.wait_for(|stopped| *stopped) => return,
            _ = prune.tick() => core.prune(),
            accepted = listener.accept() => {
                let Ok((stream, peer)) = accepted else { continue };
                let Ok(slot) = slots.clone().try_acquire_owned() else { continue };
                if !peer.ip().is_loopback() {
                    continue;
                }
                let (core, stop) = (core.clone(), stop.clone());
                // Owned by the listener: ends with the client, its time limits or the stop.
                tokio::spawn(async move {
                    let _slot = slot;
                    serve(core, stream, port, stop).await;
                });
            }
        }
    }
}

/// Answers requests on one connection until the client closes, a limit is broken or `stop`.
/// `port` is the one the client was told, which its `Host` header must name.
pub(crate) async fn serve<S: AsyncRead + AsyncWrite + Unpin>(
    core: Arc<Core>,
    mut stream: S,
    port: u16,
    mut stop: watch::Receiver<bool>,
) {
    let mut buffer = Vec::new();
    loop {
        let read = tokio::select! {
            _ = stop.wait_for(|stopped| *stopped) => return,
            read = http::read(&mut stream, &mut buffer) => read,
        };
        let reply = match read {
            Ok(request) => {
                let mut reply = mcp::handle(&core, &request, port);
                reply.close |= request.close;
                reply
            }
            Err(failure) => match failure.status() {
                Some(status) => http::Reply::empty(status),
                None => return,
            },
        };
        if !http::write(&mut stream, &reply).await || reply.close {
            return;
        }
    }
}

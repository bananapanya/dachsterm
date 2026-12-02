//! The user's keys and Git credentials for an agent on a server (AC.11, design §9.3). A runner
//! gets fixed socket links in its folder; each attach points them at its own connection's.
use super::runner::{self, Forwarding, Links};
use crate::ssh::{Connections, Host};
use russh::client;

/// How a new runner is started, by the session settings of the connection it starts through.
/// The Git link needs the server's home folder, so it is looked up only when Git is forwarded.
pub async fn forwarding(
    connections: &Connections,
    connection: &str,
    handle: &client::Handle<Host>,
    runner: &str,
) -> Forwarding {
    let Ok(control) = connections.control(connection) else {
        return Forwarding::default();
    };
    let git = match control.profile.forward_git_credentials {
        true => runner::home(handle)
            .await
            .and_then(|home| runner::git_link(&home, runner)),
        false => None,
    };
    Forwarding {
        agent: control.profile.forward_agent,
        git,
    }
}

/// What an attach through `connection` links: its forwarded agent, asked for on the reading
/// channel, and its Git credential socket, while the connection forwards one.
pub fn links(connections: &Connections, connection: &str) -> Links {
    Links {
        agent: connections
            .control(connection)
            .is_ok_and(|control| control.profile.forward_agent),
        git: crate::git_credential::path_of(connections, connection),
    }
}

//! `kube_port_forward_*`: a service's or pod's port on this PC (design IX.4). On a server,
//! `kubectl port-forward` listens on the server's 127.0.0.1 and a temporary tunnel brings that port
//! here; on this computer's own cluster kubectl listens here and there is no tunnel. The registry
//! owns both halves, so whichever ends first takes the other with it. Nothing is saved, and a
//! reconnect does not open anything again.
use super::{
    link_of,
    runner::{Failed, Kubectl, Link},
    settings::{KubeSettings, check_namespace, check_pod},
    state::{ForwardRefusal, ForwardStop, KubeState, classify_forward, server_refusal},
};
use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState,
    remote_exec::{Limits, Streamed, quote},
    ssh::Connections,
    storage::Result,
    tunnels::{Config, Tunnels},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    ops::ControlFlow,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{State, ipc::Channel};
use tokio::sync::{oneshot, watch};
use uuid::Uuid;

/// A forward lasts until it is closed. The limit is only there because every run has one.
const FORWARD: Limits = Limits {
    timeout: Duration::from_secs(30 * 24 * 60 * 60),
    max_output: 1024 * 1024,
};
/// kubectl printed its line within a second in IX.0; this also covers a slow API server.
const READY_WITHIN: Duration = Duration::from_secs(20);
/// Each one holds an SSH channel and a listener here.
const MAX_FORWARDS: usize = 16;
/// What is kept of stdout while looking for the first line. Nothing is kept after it.
const MAX_WAITING_OUTPUT: usize = 64 * 1024;
const LOCAL_ATTEMPTS: u16 = 10;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TargetKind {
    Service,
    Pod,
}
impl TargetKind {
    pub(super) fn resource(self) -> &'static str {
        match self {
            TargetKind::Service => "svc",
            TargetKind::Pod => "pod",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Target {
    pub(super) namespace: String,
    pub(super) kind: TargetKind,
    pub(super) name: String,
}
impl Target {
    pub(super) fn check(&self) -> Result<()> {
        if self.namespace.is_empty() {
            return Err(Msg::NATIVE_PORT_FORWARD_NAMESPACE_IS_REQUIRED.into());
        }
        check_namespace(&self.namespace)?;
        check_pod(&self.name).map_err(|_| Msg::NATIVE_PORT_FORWARD_INVALID_TARGET_NAME.to_string())
    }
    fn label(&self, port: u16) -> String {
        format!("{}/{}:{port}", self.kind.resource(), self.name)
    }
}

/// One open forward, as the header's list shows it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Forward {
    id: String,
    connection_id: String,
    target: Target,
    /// The service or pod port the user chose, not the container port kubectl prints.
    port: u16,
    /// Where it is on this PC, always on 127.0.0.1.
    local_port: u16,
    /// Through a temporary tunnel, so the server's other accounts can reach it while it is open.
    on_server: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Started {
    Open { forward: Forward },
    Refused { reason: ForwardRefusal },
    Blocked { state: KubeState },
}

/// Sent once when a forward that was open stops for any reason.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Ending {
    /// The user, the tab or the app closed it.
    Closed,
    /// kubectl ended: the pod went away, or nothing listened on its port.
    Exited {
        message: String,
    },
    Disconnected,
    Lost {
        state: KubeState,
    },
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ended {
    id: String,
    ending: Ending,
}

struct Entry {
    forward: Forward,
    stop: watch::Sender<bool>,
}

#[derive(Clone, Default)]
pub struct PortForwards(Arc<Mutex<HashMap<String, Entry>>>);
impl PortForwards {
    fn same(&self, connection: &str, target: &Target, port: u16) -> Option<Forward> {
        self.0
            .lock()
            .unwrap()
            .values()
            .map(|entry| &entry.forward)
            .find(|f| f.connection_id == connection && &f.target == target && f.port == port)
            .cloned()
    }
    fn count(&self) -> usize {
        self.0.lock().unwrap().len()
    }
    fn stop_where(&self, keep: impl Fn(&Forward) -> bool) {
        for entry in self.0.lock().unwrap().values() {
            if !keep(&entry.forward) {
                let _ = entry.stop.send(true);
            }
        }
    }
    fn stop(&self, request: StopRequest) {
        match request {
            StopRequest::One { id } => self.stop_where(|f| f.id != id),
            StopRequest::Connection { id } => self.stop_where(|f| f.connection_id != id),
        }
    }
    /// The app is quitting. Each forward's task removes itself once its kubectl is gone.
    pub fn shutdown(&self) {
        self.stop_where(|_| false);
    }
    pub fn is_empty(&self) -> bool {
        self.count() == 0
    }
}

/// `kubectl port-forward` with kubectl choosing the port, so two forwards never collide. With
/// `--address 127.0.0.1` there is only the IPv4 line (IX.0(2)).
fn command_line(kube: &KubeSettings, target: &Target, port: u16) -> String {
    let kubectl = Kubectl {
        command: &kube.kubectl,
        kubeconfig: &kube.kubeconfig,
    };
    let args = format!(
        "-n {} port-forward --address 127.0.0.1 {} {}",
        quote(&target.namespace),
        quote(&format!("{}/{}", target.kind.resource(), target.name)),
        quote(&format!(":{port}")),
    );
    kubectl.streaming(&kube.context, &args)
}

/// Measured in IX.0(2): kubectl outlives its channel, whether the channel or the whole connection
/// closes, and keeps the server's port until a connection arrives to fail. sshd ends a non-PTY
/// channel's stdin when the channel goes, so `cat` waiting on it is what stops kubectl. kubectl
/// can also end first (the pod went away), and then the script ends too, which closes the channel.
/// `cat` reads a copy of stdin on fd 3 because a background job's own stdin is /dev/null, and it
/// writes nowhere so an orphaned `cat` does not hold the channel open. POSIX sh only.
fn server_script(command: &str) -> String {
    format!(
        "exec 3<&0\n\
         {command} </dev/null 3<&- & p=$!\n\
         {{ cat <&3 >/dev/null 2>&1; kill \"$p\" 2>/dev/null; }} >/dev/null 2>&1 & w=$!\n\
         exec 3<&-\n\
         wait \"$p\" 2>/dev/null\n\
         s=$?\n\
         kill \"$w\" 2>/dev/null\n\
         exit \"$s\"\n"
    )
}

/// `Forwarding from 127.0.0.1:<port> -> <container port>`. The right side is the container's port
/// and is not shown. `Handling connection for <n>` comes once per connection and is not this.
fn forwarding_port(line: &str) -> Option<u16> {
    let rest = line.trim_end().strip_prefix("Forwarding from 127.0.0.1:")?;
    let (local, remote) = rest.split_once(" -> ")?;
    remote.parse::<u16>().ok()?;
    local.parse::<u16>().ok().filter(|port| *port != 0)
}

/// Reads stdout until the first forwarding line and then nothing more.
struct Waiting {
    pending: Vec<u8>,
    ready: Option<oneshot::Sender<u16>>,
}
impl Waiting {
    fn push(&mut self, piece: &[u8]) {
        if self.ready.is_none() {
            return;
        }
        self.pending.extend_from_slice(piece);
        let mut start = 0;
        while let Some(at) = self.pending[start..].iter().position(|b| *b == b'\n') {
            let line = String::from_utf8_lossy(&self.pending[start..start + at]).into_owned();
            start += at + 1;
            if let Some(port) = forwarding_port(&line)
                && let Some(ready) = self.ready.take()
            {
                let _ = ready.send(port);
                self.pending = Vec::new();
                return;
            }
        }
        self.pending.drain(..start);
        if self.pending.len() > MAX_WAITING_OUTPUT {
            self.pending.clear();
        }
    }
}

enum Run {
    Stopped,
    Finished(Streamed),
    Failed(Failed),
}

async fn follow(
    link: Link,
    kube: KubeSettings,
    line: String,
    ready: oneshot::Sender<u16>,
    mut stop: watch::Receiver<bool>,
) -> Run {
    let runner = link.runner(&kube);
    let script = if runner.is_local() {
        line
    } else {
        server_script(&line)
    };
    let mut waiting = Waiting {
        pending: Vec::new(),
        ready: Some(ready),
    };
    let run = runner.stream(&script, FORWARD, |piece| {
        waiting.push(piece);
        ControlFlow::Continue(())
    });
    // Dropping the run closes the channel or kills the local kubectl.
    tokio::select! {
        result = run => match result {
            Ok(streamed) => Run::Finished(streamed),
            Err(failed) => Run::Failed(failed),
        },
        _ = stop.wait_for(|stop| *stop) => Run::Stopped,
    }
}

fn before_open(run: Run) -> Started {
    match run {
        Run::Stopped => Started::Blocked {
            state: KubeState::TimedOut,
        },
        Run::Failed(failed) => Started::Blocked {
            state: failed.into_state(),
        },
        Run::Finished(Streamed { stderr, exit }) => match classify_forward(exit, &stderr) {
            ForwardStop::Refused(reason) => Started::Refused { reason },
            ForwardStop::Other(KubeState::Ready) => Started::Blocked {
                state: KubeState::Unknown {
                    message: Msg::NATIVE_PORT_FORWARD_KUBECTL_ENDED_BEFORE_OPENING.into(),
                },
            },
            ForwardStop::Other(state) => Started::Blocked { state },
        },
    }
}

fn after_open(run: Run, disconnected: bool) -> Ending {
    match run {
        Run::Stopped => Ending::Closed,
        _ if disconnected => Ending::Disconnected,
        Run::Failed(failed) => Ending::Lost {
            state: failed.into_state(),
        },
        Run::Finished(Streamed { stderr, exit }) => Ending::Exited {
            message: server_refusal(exit, &stderr),
        },
    }
}

/// Tries the chosen port first, as `openTemporaryTunnel` does, then lets this PC pick one.
async fn open_tunnel(
    tunnels: &Arc<Tunnels>,
    connections: &Arc<Connections>,
    connection: &str,
    target: &Target,
    port: u16,
    server_port: u16,
) -> Result<(String, u16)> {
    let profile_id = connections.control(connection)?.profile.id.clone();
    let id = format!("kube-pf-{}", Uuid::new_v4());
    let tries = (0..LOCAL_ATTEMPTS)
        .filter_map(|step| port.checked_add(step))
        .chain([0]);
    let mut failure = Msg::NATIVE_PORT_FORWARD_NO_FREE_LOCAL_PORT.to_string();
    for local in tries {
        let config = Config {
            id: id.clone(),
            profile_id: profile_id.clone(),
            name: target.label(port).chars().take(100).collect(),
            kind: "local".into(),
            port: local,
            host: "127.0.0.1".into(),
            target_port: server_port,
            auto_start: false,
        };
        match tunnels
            .start(connections.clone(), connection.to_string(), config)
            .await
        {
            Ok(full) => {
                let opened = tunnels.list().into_iter().find(|s| s.id == full);
                return Ok((full, opened.map_or(local, |s| s.port)));
            }
            Err(error) => failure = error,
        }
    }
    Err(failure)
}

/// What opening needs besides the request. The command hands over the app's own.
pub struct Owners<'a> {
    pub forwards: &'a PortForwards,
    pub connections: &'a Arc<Connections>,
    pub tunnels: &'a Arc<Tunnels>,
}

/// Starts kubectl, waits for its line, brings the port here and registers both halves. `on_end`
/// runs once when an opened forward stops, whatever stopped it.
async fn open(
    owners: Owners<'_>,
    link: Link,
    id: String,
    kube: KubeSettings,
    target: Target,
    port: u16,
    on_end: impl FnOnce(Ended) + Send + 'static,
) -> Result<Started> {
    let Owners {
        forwards,
        connections,
        tunnels,
    } = owners;
    if let Some(forward) = forwards.same(&id, &target, port) {
        return Ok(Started::Open { forward });
    }
    if forwards.count() >= MAX_FORWARDS {
        return Err(Msg::NATIVE_PORT_FORWARD_TOO_MANY_FORWARDS.format(&[("count", &MAX_FORWARDS)]));
    }
    let (stop, stopped) = watch::channel(false);
    let (ready, opened) = oneshot::channel();
    let line = command_line(&kube, &target, port);
    let mut task = tokio::spawn(follow(link.clone(), kube, line, ready, stopped));
    let server_port = tokio::select! {
        port = opened => port.ok(),
        _ = tokio::time::sleep(READY_WITHIN) => None,
    };
    let Some(server_port) = server_port else {
        let _ = stop.send(true);
        let run = (&mut task).await.unwrap_or(Run::Stopped);
        return Ok(before_open(run));
    };
    let (tunnel, local_port) = match &link {
        Link::Local => (None, server_port),
        Link::Ssh(_) => {
            match open_tunnel(tunnels, connections, &id, &target, port, server_port).await {
                Ok((tunnel, local)) => (Some(tunnel), local),
                Err(error) => {
                    let _ = stop.send(true);
                    let _ = task.await;
                    return Err(error);
                }
            }
        }
    };
    let forward = Forward {
        id: Uuid::new_v4().to_string(),
        connection_id: id,
        target,
        port,
        local_port,
        on_server: tunnel.is_some(),
    };
    forwards.0.lock().unwrap().insert(
        forward.id.clone(),
        Entry {
            forward: forward.clone(),
            stop,
        },
    );
    let registry = forwards.clone();
    let tunnels = tunnels.clone();
    let key = forward.id.clone();
    tokio::spawn(async move {
        let run = task.await.unwrap_or(Run::Stopped);
        if let Some(tunnel) = tunnel {
            tunnels.stop(&tunnel);
        }
        registry.0.lock().unwrap().remove(&key);
        let lost = matches!(&link, Link::Ssh(handle) if handle.is_closed());
        on_end(Ended {
            id: key,
            ending: after_open(run, lost),
        });
    });
    Ok(Started::Open { forward })
}

#[tauri::command]
pub async fn kube_port_forward_start(
    state: State<'_, AppState>,
    forwards: State<'_, PortForwards>,
    id: String,
    kube: KubeSettings,
    target: Target,
    port: u16,
    on_event: Channel<Ended>,
) -> Result<Started> {
    let link = link_of(&state, &id)?;
    link.check(&kube)?;
    target.check()?;
    if port == 0 {
        return Err(Msg::NATIVE_PORT_FORWARD_CHOOSE_PORT.into());
    }
    let owners = Owners {
        forwards: &forwards,
        connections: &state.connections,
        tunnels: &state.tunnels,
    };
    open(owners, link, id, kube, target, port, move |ended| {
        // The screen may be gone; then there is no one to tell.
        let _ = on_event.send(ended);
    })
    .await
}

#[derive(Deserialize)]
#[serde(tag = "scope", rename_all = "camelCase", deny_unknown_fields)]
pub enum StopRequest {
    One {
        id: String,
    },
    /// The Kubernetes workspace of this connection closed.
    Connection {
        id: String,
    },
}

#[tauri::command]
pub fn kube_port_forward_stop(forwards: State<'_, PortForwards>, request: StopRequest) {
    forwards.stop(request);
}

// The kind fixture's helpers are Unix-only.
#[cfg(all(test, unix))]
mod cluster_test;
#[cfg(test)]
mod fixture_test;
#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> KubeSettings {
        KubeSettings {
            context: "kind-x".into(),
            namespace: String::new(),
            kubectl: "/opt/kube/bin/kubectl".into(),
            kubeconfig: "/opt/kube/config".into(),
            operate: false,
        }
    }

    fn web() -> Target {
        Target {
            namespace: "pf".into(),
            kind: TargetKind::Service,
            name: "web".into(),
        }
    }

    #[test]
    fn kubectl_picks_the_server_port_and_listens_only_on_loopback() {
        assert_eq!(
            command_line(&settings(), &web(), 80),
            "KUBECONFIG='/opt/kube/config' /opt/kube/bin/kubectl --context 'kind-x' \
             -n 'pf' port-forward --address 127.0.0.1 'svc/web' ':80'"
        );
        let pod = Target {
            kind: TargetKind::Pod,
            name: "web-1".into(),
            ..web()
        };
        assert!(command_line(&settings(), &pod, 9090).ends_with("'pod/web-1' ':9090'"));
        // A streaming run: `--request-timeout` would end the forward.
        assert!(!command_line(&settings(), &pod, 1).contains("request-timeout"));
    }

    #[test]
    fn this_computer_runs_the_same_line_as_one_process_without_a_shell() {
        let kube = KubeSettings {
            kubectl: "/Applications/Rancher Desktop.app/bin/kubectl".into(),
            kubeconfig: String::new(),
            ..settings()
        };
        let invocation = super::super::local_run::parse(
            &command_line(&kube, &web(), 80),
            "/Applications/Rancher Desktop.app/bin/kubectl",
        )
        .unwrap();
        assert_eq!(
            invocation.args,
            [
                "--context",
                "kind-x",
                "-n",
                "pf",
                "port-forward",
                "--address",
                "127.0.0.1",
                "svc/web",
                ":80"
            ]
        );
    }

    #[test]
    fn the_server_script_waits_on_stdin_and_on_kubectl() {
        let script = server_script("kubectl port-forward x :80");
        assert!(
            script.starts_with("exec 3<&0\nkubectl port-forward x :80 </dev/null 3<&- & p=$!\n")
        );
        assert!(script.contains("cat <&3 >/dev/null 2>&1; kill \"$p\""));
        assert!(script.contains("wait \"$p\" 2>/dev/null"));
        // POSIX sh only: no `wait -n`, no arrays, no `[[`.
        for bashism in ["wait -n", "[[", "$(("] {
            assert!(!script.contains(bashism), "{bashism}");
        }
    }

    #[test]
    fn reads_the_measured_forwarding_line() {
        assert_eq!(
            forwarding_port("Forwarding from 127.0.0.1:36395 -> 80"),
            Some(36395)
        );
        assert_eq!(
            forwarding_port("Forwarding from 127.0.0.1:36395 -> 8080\r"),
            Some(36395)
        );
        for other in [
            "Handling connection for 36395",
            "Forwarding from [::1]:36395 -> 80",
            "Forwarding from 127.0.0.1:0 -> 80",
            "Forwarding from 127.0.0.1:99999 -> 80",
            "Forwarding from 127.0.0.1:36395 -> http",
            "say Forwarding from 127.0.0.1:1 -> 80",
        ] {
            assert_eq!(forwarding_port(other), None, "{other}");
        }
    }

    #[test]
    fn the_first_forwarding_line_is_found_however_the_output_is_cut() {
        let (ready, mut opened) = oneshot::channel();
        let mut waiting = Waiting {
            pending: Vec::new(),
            ready: Some(ready),
        };
        for piece in [
            &b"Forwarding fr"[..],
            b"om 127.0.0.1:4",
            b"1000 -> 80\nHandling",
        ] {
            waiting.push(piece);
        }
        assert_eq!(opened.try_recv().unwrap(), 41000);
        // Nothing is kept after that, however many connections are reported.
        waiting.push(&b"Handling connection for 41000\n".repeat(10_000));
        assert!(waiting.pending.is_empty());
    }

    #[test]
    fn output_without_the_line_is_not_kept_without_bound() {
        let (ready, _opened) = oneshot::channel();
        let mut waiting = Waiting {
            pending: Vec::new(),
            ready: Some(ready),
        };
        waiting.push(&vec![b'x'; MAX_WAITING_OUTPUT + 1]);
        assert!(waiting.pending.is_empty());
    }

    #[test]
    fn targets_are_checked_before_anything_runs() {
        assert!(web().check().is_ok());
        for bad in [
            Target {
                namespace: String::new(),
                ..web()
            },
            Target {
                namespace: "a b".into(),
                ..web()
            },
            Target {
                name: "web; reboot".into(),
                ..web()
            },
            Target {
                name: "-web".into(),
                ..web()
            },
        ] {
            assert!(bad.check().is_err(), "{bad:?}");
        }
    }

    fn entry(id: &str, connection: &str, name: &str) -> (watch::Receiver<bool>, Entry) {
        let (stop, stopped) = watch::channel(false);
        let forward = Forward {
            id: id.into(),
            connection_id: connection.into(),
            target: Target {
                name: name.into(),
                ..web()
            },
            port: 80,
            local_port: 8080,
            on_server: true,
        };
        (stopped, Entry { forward, stop })
    }

    #[test]
    fn closing_a_tab_stops_only_its_own_forwards() {
        let forwards = PortForwards::default();
        let mut watching = Vec::new();
        for (id, connection, name) in [("1", "a", "web"), ("2", "a", "api"), ("3", "b", "web")] {
            let (stopped, entry) = entry(id, connection, name);
            forwards.0.lock().unwrap().insert(id.into(), entry);
            watching.push(stopped);
        }
        assert!(forwards.same("a", &web(), 80).is_some());
        assert!(forwards.same("a", &web(), 81).is_none());

        forwards.stop(StopRequest::One { id: "2".into() });
        let stopped: Vec<_> = watching.iter().map(|w| *w.borrow()).collect();
        assert_eq!(stopped, [false, true, false]);

        forwards.stop(StopRequest::Connection { id: "a".into() });
        let stopped: Vec<_> = watching.iter().map(|w| *w.borrow()).collect();
        assert_eq!(stopped, [true, true, false]);

        forwards.shutdown();
        assert!(watching.iter().all(|w| *w.borrow()));
    }

    #[test]
    fn a_failure_before_the_port_opened_says_why() {
        let finished = |exit, stderr: &str| {
            Run::Finished(Streamed {
                stderr: stderr.as_bytes().to_vec(),
                exit,
            })
        };
        assert_eq!(
            before_open(finished(
                Some(1),
                "error: Service web does not have a service port 8081"
            )),
            Started::Refused {
                reason: ForwardRefusal::NoSuchPort
            }
        );
        // kubectl 1.24 can end with 0 without having forwarded anything.
        assert!(matches!(
            before_open(finished(Some(0), "")),
            Started::Blocked {
                state: KubeState::Unknown { .. }
            }
        ));
        assert_eq!(
            before_open(Run::Stopped),
            Started::Blocked {
                state: KubeState::TimedOut
            }
        );
        assert_eq!(
            before_open(Run::Failed(Failed::ChannelLimit)),
            Started::Blocked {
                state: KubeState::ChannelLimit
            }
        );
    }

    #[test]
    fn an_open_forward_that_ends_says_how() {
        let lost_pod = || {
            Run::Finished(Streamed {
                stderr: b"E1130 lost\nerror: lost connection to pod\n".to_vec(),
                exit: Some(1),
            })
        };
        assert_eq!(
            after_open(lost_pod(), false),
            Ending::Exited {
                message: "error: lost connection to pod".into()
            }
        );
        assert_eq!(after_open(lost_pod(), true), Ending::Disconnected);
        assert_eq!(after_open(Run::Stopped, true), Ending::Closed);
    }
    /// The wrapper under this computer's `sh` (dash on Linux CI, bash as sh on macOS) with a stand-in
    /// for kubectl. Closing stdin is what sshd does when the channel or connection goes away.
    #[cfg(unix)]
    mod wrapper {
        use super::server_script;
        use std::{
            io::{BufRead, BufReader},
            process::{Child, Command, Stdio},
            thread::sleep,
            time::{Duration, Instant},
        };

        /// Prints its pid where kubectl prints its line, then waits like a forward does.
        const STAND_IN: &str = "sh -c 'echo $$; exec sleep 600'";

        fn start(command: &str) -> (Child, u32) {
            let mut child = Command::new("sh")
                .args(["-c", &server_script(command)])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let mut line = String::new();
            BufReader::new(child.stdout.take().unwrap())
                .read_line(&mut line)
                .unwrap();
            (child, line.trim().parse().unwrap_or(0))
        }

        fn ends_within(child: &mut Child, limit: Duration) -> bool {
            let started = Instant::now();
            while started.elapsed() < limit {
                if child.try_wait().unwrap().is_some() {
                    return true;
                }
                sleep(Duration::from_millis(20));
            }
            false
        }

        fn alive(pid: u32) -> bool {
            Command::new("kill")
                .args(["-0", &pid.to_string()])
                .stderr(Stdio::null())
                .status()
                .unwrap()
                .success()
        }

        #[test]
        fn closing_stdin_stops_kubectl_and_the_script() {
            let (mut child, pid) = start(STAND_IN);
            assert!(pid > 0 && alive(pid));
            sleep(Duration::from_millis(200));
            assert!(
                child.try_wait().unwrap().is_none(),
                "ended while stdin was open"
            );
            drop(child.stdin.take());
            assert!(
                ends_within(&mut child, Duration::from_secs(5)),
                "script kept running"
            );
            assert!(!alive(pid), "kubectl left running");
        }

        #[test]
        fn kubectl_ending_first_ends_the_script_with_stdin_still_open() {
            let (mut child, _) =
                start("sh -c 'echo \"Forwarding from 127.0.0.1:1 -> 80\"; sleep 0.2; exit 3'");
            assert!(
                ends_within(&mut child, Duration::from_secs(5)),
                "script kept running"
            );
            assert_eq!(child.wait().unwrap().code(), Some(3));
            drop(child.stdin.take());
        }
    }
}

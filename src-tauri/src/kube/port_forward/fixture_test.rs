//! The product path of a forward on a real OpenSSH server (Debian, `/bin/sh` is dash): russh's
//! exec channel, the wrapper, the temporary tunnel and the registry. kubectl is a stand-in that
//! prints kubectl's line and serves a TCP port, because what is checked here is what happens to the
//! process when the app closes its side; kubectl's own output was measured in IX.0(2).
//! Needs `npm run connect:fixture -- up` (the jump host on 127.0.0.1:42222).
use super::*;
use crate::{
    remote_exec,
    ssh::{Event, Sink},
    storage::{Profile, Store},
};
use std::path::Path;
use tokio::{
    io::AsyncReadExt,
    net::TcpStream,
    sync::mpsc,
    time::{sleep, timeout},
};
use zeroize::Zeroizing;

/// Each run's processes carry this word, so the check finds them and nothing else.
const MARK: &str = "dachsterm-ix4-stand-in";
/// The same word as a pattern that does not match itself, so the shell running `pgrep` is not
/// counted.
const PATTERN: &str = "[d]achsterm-ix4-stand-in";

/// `serve` answers each connection with a line; `exit` ends after a second as a pod that went
/// away does; `refuse` fails at once with kubectl 1.36's RBAC words.
fn stand_in(mode: &str) -> String {
    let python = String::from(
        "import socket,sys,time\n\
         mode=sys.argv[1]\n\
         if mode=='refuse':\n\
         \x20   sys.stderr.write('error: error upgrading connection: unable to upgrade connection: pods \"web-1\" is forbidden: User \"v\" cannot create resource \"pods/portforward\" in API group \"\" in the namespace \"pf\"\\n'); sys.exit(1)\n\
         s=socket.socket(); s.bind(('127.0.0.1',0)); s.listen(8)\n\
         port=s.getsockname()[1]\n\
         print('Forwarding from 127.0.0.1:%d -> 8080' % port, flush=True)\n\
         if mode=='exit':\n\
         \x20   time.sleep(1); sys.stderr.write('error: lost connection to pod\\n'); sys.exit(1)\n\
         while True:\n\
         \x20   c,_=s.accept(); print('Handling connection for %d' % port, flush=True); c.sendall(b'hello\\n'); c.close()\n",
    );
    format!(
        "#!/bin/sh\nexec python3 -c {} {mode} {MARK}\n",
        remote_exec::quote(&python)
    )
}

struct Server {
    connections: Arc<Connections>,
    id: String,
}

async fn connect_once(dir: &Path) -> std::result::Result<Server, String> {
    let secrets = std::env::temp_dir().join("dachsterm-connect-fixture");
    let password = std::fs::read_to_string(secrets.join("user.password"))
        .expect("run npm run connect:fixture -- up")
        .trim()
        .to_string();
    let store = Arc::new(Store::open(&dir.join("s.sqlite3")).unwrap());
    let mut profile = Profile::imported("jump", "127.0.0.1", "probe", 42222);
    profile.id.clear();
    let profile = store.save(profile, None).unwrap();
    let connections = Arc::new(Connections::default());
    let (tx, mut events) = mpsc::unbounded_channel();
    let sink: Sink = Arc::new(move |event| {
        let _ = tx.send(event);
        Ok(())
    });
    let id = Uuid::new_v4().to_string();
    let known = vec![dir.join("known_hosts")];
    connections
        .start(
            id.clone(),
            profile,
            Zeroizing::new(password),
            known,
            sink,
            store,
        )
        .unwrap();
    loop {
        let event = timeout(Duration::from_secs(60), events.recv())
            .await
            .map_err(|_| "no answer from the fixture".to_string())?
            .ok_or("connection ended")?;
        let control = || connections.control(&id).unwrap();
        match event {
            Event::HostKey { challenge, .. } => {
                assert_eq!(
                    control().trust_request.lock().unwrap().take(),
                    Some(challenge)
                );
                control().trust.send(Some(true)).unwrap();
            }
            Event::Data { seq, .. } => {
                let _ = control().ack.send(seq);
            }
            Event::State { status, .. } if status == "connected" => break,
            Event::State { status, message } if status == "error" || status == "closed" => {
                return Err(format!("{status}: {message}"));
            }
            _ => {}
        }
    }
    // The shell keeps writing and waits for each frame's ACK, as the screen would send it. Without
    // them the whole connection stops, exec channels included.
    let acks = connections.clone();
    let tab = id.clone();
    tokio::spawn(async move {
        while let Some(event) = events.recv().await {
            if let (Event::Data { seq, .. }, Ok(control)) = (event, acks.control(&tab)) {
                let _ = control.ack.send(seq);
            }
        }
    });
    Ok(Server { connections, id })
}

/// The fixture shares Docker with whatever else runs there and can be slow to log in.
async fn connect(dir: &Path) -> Server {
    let mut failures = Vec::new();
    for _ in 0..3 {
        match connect_once(dir).await {
            Ok(server) => return server,
            Err(failure) => failures.push(failure),
        }
    }
    panic!("could not log in to the fixture: {failures:?}")
}

impl Server {
    fn link(&self) -> Link {
        Link::Ssh(self.connections.handle(&self.id).unwrap())
    }
    async fn run(&self, script: &str) -> String {
        let handle = self.connections.handle(&self.id).unwrap();
        let limits = Limits {
            timeout: Duration::from_secs(30),
            max_output: 64 * 1024,
        };
        let output = remote_exec::run(&handle, script, limits).await.unwrap();
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }
    /// The stand-ins still running, counted by their mark.
    async fn left(&self) -> u32 {
        self.run(&format!("pgrep -f -- '{PATTERN}' | wc -l"))
            .await
            .parse()
            .unwrap()
    }
    async fn install(&self) {
        for mode in ["serve", "exit", "refuse"] {
            let script = remote_exec::quote(&stand_in(mode));
            self.run(&format!(
                "printf '%s' {script} > /tmp/kubectl-{mode} && chmod 755 /tmp/kubectl-{mode}"
            ))
            .await;
        }
        self.run(&format!("pkill -f -- '{PATTERN}'; true")).await;
    }
}

fn settings(mode: &str) -> KubeSettings {
    KubeSettings {
        context: "kind-x".into(),
        namespace: String::new(),
        kubectl: format!("/tmp/kubectl-{mode}"),
        kubeconfig: String::new(),
        operate: false,
    }
}

fn target() -> Target {
    Target {
        namespace: "pf".into(),
        kind: TargetKind::Service,
        name: "web".into(),
    }
}

async fn start(
    server: &Server,
    forwards: &PortForwards,
    tunnels: &Arc<Tunnels>,
    mode: &str,
) -> (Started, mpsc::UnboundedReceiver<Ended>) {
    let (tx, ended) = mpsc::unbounded_channel();
    let owners = Owners {
        forwards,
        connections: &server.connections,
        tunnels,
    };
    let started = open(
        owners,
        server.link(),
        server.id.clone(),
        settings(mode),
        target(),
        18080,
        move |end| {
            let _ = tx.send(end);
        },
    )
    .await
    .unwrap();
    (started, ended)
}

async fn hello(port: u16) -> String {
    let mut socket = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let mut text = String::new();
    timeout(Duration::from_secs(10), socket.read_to_string(&mut text))
        .await
        .unwrap()
        .unwrap();
    text
}

async fn gone(server: &Server) -> bool {
    for _ in 0..50 {
        if server.left().await == 0 {
            return true;
        }
        sleep(Duration::from_millis(100)).await;
    }
    false
}

#[tokio::test]
#[ignore = "needs npm run connect:fixture -- up; run with npm run probe:kube-forward"]
async fn a_forward_on_a_real_server_ends_with_whatever_ends_first() {
    let dir = tempfile::tempdir().unwrap();
    let server = connect(dir.path()).await;
    // Opened now: the last part drops `server` and looks from here.
    let watcher = connect(dir.path()).await;
    server.install().await;
    let forwards = PortForwards::default();
    let tunnels = Arc::new(Tunnels::default());

    // Opened, used through the tunnel, then closed by the user: kubectl goes with the channel.
    let (started, mut ended) = start(&server, &forwards, &tunnels, "serve").await;
    let Started::Open { forward } = started else {
        panic!("{started:?}");
    };
    assert!(forward.on_server);
    assert_eq!(hello(forward.local_port).await, "hello\n");
    assert_eq!(server.left().await, 1);
    forwards.stop(StopRequest::One {
        id: forward.id.clone(),
    });
    let end = timeout(Duration::from_secs(10), ended.recv())
        .await
        .unwrap();
    assert_eq!(end.map(|e| e.ending), Some(Ending::Closed));
    assert!(gone(&server).await, "kubectl left running after closing");
    assert!(forwards.is_empty());
    assert!(
        TcpStream::connect(("127.0.0.1", forward.local_port))
            .await
            .is_err(),
        "the tunnel kept listening"
    );

    // kubectl ends first, as when its pod goes away: the tunnel and the entry go with it.
    let (started, mut ended) = start(&server, &forwards, &tunnels, "exit").await;
    let Started::Open { forward } = started else {
        panic!("{started:?}");
    };
    let end = timeout(Duration::from_secs(10), ended.recv())
        .await
        .unwrap();
    assert_eq!(
        end.map(|e| e.ending),
        Some(Ending::Exited {
            message: "error: lost connection to pod".into()
        })
    );
    assert!(forwards.is_empty());
    assert!(gone(&server).await);
    assert!(
        TcpStream::connect(("127.0.0.1", forward.local_port))
            .await
            .is_err()
    );

    // Refused before opening: nothing is registered and the reason is classified.
    let (started, _) = start(&server, &forwards, &tunnels, "refuse").await;
    assert_eq!(
        started,
        Started::Refused {
            reason: ForwardRefusal::Forbidden
        }
    );
    assert!(forwards.is_empty());

    // The whole connection drops: checked from a second connection.
    let (started, mut ended) = start(&server, &forwards, &tunnels, "serve").await;
    assert!(matches!(started, Started::Open { .. }), "{started:?}");
    assert_eq!(watcher.left().await, 1);
    server
        .connections
        .control(&server.id)
        .unwrap()
        .stop
        .send(true)
        .unwrap();
    let end = timeout(Duration::from_secs(15), ended.recv())
        .await
        .unwrap();
    assert!(end.is_some());
    assert!(forwards.is_empty());
    assert!(
        gone(&watcher).await,
        "kubectl left running after the connection dropped"
    );
}

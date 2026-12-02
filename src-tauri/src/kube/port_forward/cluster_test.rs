//! IX.4 against a real kind cluster: the app's SSH connection to the fixture's OpenSSH server, the
//! real kubectl there and the real API server. `fixture_test` covers the same path with a stand-in
//! kubectl; this one checks what kubectl itself does: the line it prints, the refusals the app
//! classifies, the bytes through the tunnel and how it ends when its pod goes away.
//! Needs `scripts/kube-fixture.sh <cluster> up`. Never print the viewer account's token.
use super::*;
use crate::{
    kube::{
        action_cluster_test::{Cluster, connect},
        forward_ports::{self, PortsRead},
    },
    storage::Store,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    sync::mpsc,
    time::{sleep, timeout},
};

const NAMESPACE: &str = "ix4-forward";

const MANIFEST: &str = r#"
apiVersion: v1
kind: Namespace
metadata: { name: ix4-forward }
---
apiVersion: apps/v1
kind: Deployment
metadata: { name: web, namespace: ix4-forward }
spec:
  replicas: 1
  selector: { matchLabels: { app: web } }
  template:
    metadata: { labels: { app: web } }
    spec:
      terminationGracePeriodSeconds: 1
      containers:
        - name: nginx
          image: "nginx:1.27-alpine"
          ports: [{ name: http, containerPort: 80 }]
---
apiVersion: v1
kind: Service
metadata: { name: web, namespace: ix4-forward }
spec:
  selector: { app: web }
  ports:
    - { name: http, port: 80, targetPort: http }
    - { name: alt, port: 9090, targetPort: 8080 }
---
apiVersion: v1
kind: Pod
metadata: { name: lone, namespace: ix4-forward }
spec:
  terminationGracePeriodSeconds: 1
  containers:
    - name: nginx
      image: "nginx:1.27-alpine"
      ports: [{ name: http, containerPort: 80 }]
---
apiVersion: v1
kind: ServiceAccount
metadata: { name: viewer, namespace: ix4-forward }
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata: { name: viewer, namespace: ix4-forward }
roleRef: { apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: view }
subjects: [{ kind: ServiceAccount, name: viewer, namespace: ix4-forward }]
"#;

/// A kubeconfig the probe account can read whose only user is the `view` account, which may read
/// services and pods but not create `pods/portforward`. The token stays inside the container.
fn viewer_config(cluster: &Cluster) -> &'static str {
    const PATH: &str = "/opt/kube/viewer.config";
    let script = format!(
        "set -e; k='/opt/kube/bin/kubectl --kubeconfig /opt/kube/config'
         t=$($k -n {NAMESPACE} create token viewer --duration=1h)
         umask 077; cp /opt/kube/config {PATH}
         v='/opt/kube/bin/kubectl --kubeconfig {PATH}'
         $v config set-credentials viewer --token=\"$t\" >/dev/null
         $v config set-context viewer --cluster=kind-{name} --user=viewer >/dev/null
         chown probe:probe {PATH}; echo ok",
        name = cluster.name
    );
    assert_eq!(cluster.shell(&script), "ok", "viewer kubeconfig");
    PATH
}

/// kubectl's port-forward processes and their wrapper shells on the server.
fn on_server(cluster: &Cluster) -> u32 {
    cluster
        .shell("pgrep -f '[p]ort-forward' | wc -l")
        .parse()
        .unwrap()
}

async fn none_on_server(cluster: &Cluster) -> bool {
    for _ in 0..50 {
        if on_server(cluster) == 0 {
            return true;
        }
        sleep(Duration::from_millis(100)).await;
    }
    false
}

async fn http_get(port: u16) -> String {
    let mut socket = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    socket
        .write_all(b"GET / HTTP/1.0\r\nHost: web\r\n\r\n")
        .await
        .unwrap();
    let mut text = String::new();
    timeout(Duration::from_secs(10), socket.read_to_string(&mut text))
        .await
        .unwrap()
        .unwrap();
    text
}

fn target(kind: TargetKind, name: &str) -> Target {
    Target {
        namespace: NAMESPACE.into(),
        kind,
        name: name.into(),
    }
}

struct Session {
    connections: Arc<Connections>,
    id: String,
    tunnels: Arc<Tunnels>,
    forwards: PortForwards,
}

impl Session {
    fn link(&self) -> Link {
        Link::Ssh(self.connections.handle(&self.id).unwrap())
    }

    async fn start(
        &self,
        kube: &KubeSettings,
        target: Target,
        port: u16,
    ) -> (Started, mpsc::UnboundedReceiver<Ended>) {
        let (tx, ended) = mpsc::unbounded_channel();
        let owners = Owners {
            forwards: &self.forwards,
            connections: &self.connections,
            tunnels: &self.tunnels,
        };
        let started = open(
            owners,
            self.link(),
            self.id.clone(),
            kube.clone(),
            target,
            port,
            move |end| {
                let _ = tx.send(end);
            },
        )
        .await
        .unwrap();
        (started, ended)
    }
}

async fn ending(ended: &mut mpsc::UnboundedReceiver<Ended>, within: Duration) -> Option<Ending> {
    timeout(within, ended.recv())
        .await
        .ok()
        .flatten()
        .map(|end| end.ending)
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs scripts/kube-fixture.sh; run with npm run test:kube-forward"]
async fn real_cluster_forwards_open_refuse_and_end_with_their_pod() {
    let cluster = Cluster::named("ix4");
    cluster.kube(&format!("delete namespace {NAMESPACE} --ignore-not-found"));
    cluster.apply(MANIFEST);
    cluster.kube(&format!(
        "-n {NAMESPACE} rollout status deployment/web --timeout=240s"
    ));
    cluster.kube(&format!(
        "-n {NAMESPACE} wait --for=condition=Ready pod/lone --timeout=240s"
    ));
    let viewer = viewer_config(&cluster);
    assert_eq!(on_server(&cluster), 0, "a forward was already running");

    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(&dir.path().join("db")).unwrap());
    let (connections, _handle, id) =
        connect(&store, dir.path().join("known_hosts"), &cluster).await;
    let session = Session {
        connections,
        id,
        tunnels: Arc::new(Tunnels::default()),
        forwards: PortForwards::default(),
    };
    let admin = KubeSettings {
        context: format!("kind-{}", cluster.name),
        namespace: String::new(),
        kubectl: "/opt/kube/bin/kubectl".into(),
        kubeconfig: "/opt/kube/config".into(),
        operate: false,
    };
    let limited = KubeSettings {
        context: "viewer".into(),
        kubeconfig: viewer.into(),
        ..admin.clone()
    };

    // The ports the dialog offers, from kubectl's own JSON.
    let web = target(TargetKind::Service, "web");
    let PortsRead::Ready { ports } = forward_ports::read(&session.link(), &admin, &web).await
    else {
        panic!("service ports were not read");
    };
    let offered = serde_json::to_value(&ports).unwrap();
    assert_eq!(
        offered,
        serde_json::json!([
            { "port": 80, "name": "http", "note": "→ http" },
            { "port": 9090, "name": "alt", "note": "→ 8080" },
        ])
    );
    let lone = target(TargetKind::Pod, "lone");
    let PortsRead::Ready { ports } = forward_ports::read(&session.link(), &limited, &lone).await
    else {
        panic!("the view account could not read the pod's ports");
    };
    assert_eq!(
        serde_json::to_value(&ports).unwrap(),
        serde_json::json!([{ "port": 80, "name": "http", "note": "nginx" }])
    );
    let missing = target(TargetKind::Service, "nope");
    let read = forward_ports::read(&session.link(), &admin, &missing).await;
    assert!(matches!(read, PortsRead::Blocked { .. }), "{read:?}");
    println!("PASS ports: service {offered}, pod read by the view account, missing is blocked");

    // A service port, used through the tunnel, then closed by the user.
    let (started, mut ended) = session.start(&admin, web.clone(), 80).await;
    let Started::Open { forward } = started else {
        panic!("{started:?}");
    };
    assert!(forward.on_server);
    let page = http_get(forward.local_port).await;
    assert!(page.contains("Welcome to nginx"), "{page}");
    assert!(on_server(&cluster) > 0);
    session.forwards.stop(StopRequest::One {
        id: forward.id.clone(),
    });
    assert_eq!(
        ending(&mut ended, Duration::from_secs(10)).await,
        Some(Ending::Closed)
    );
    assert!(
        none_on_server(&cluster).await,
        "kubectl left running after closing"
    );
    assert!(session.forwards.is_empty());
    assert!(
        TcpStream::connect(("127.0.0.1", forward.local_port))
            .await
            .is_err(),
        "the tunnel kept listening"
    );
    println!(
        "PASS svc/web:80 on 127.0.0.1:{} served nginx; closing removed kubectl and the tunnel",
        forward.local_port
    );

    // Refusals before anything opens, each classified from kubectl's words.
    for (kube, target, port, reason) in [
        (&limited, web.clone(), 80, ForwardRefusal::Forbidden),
        (&admin, missing.clone(), 80, ForwardRefusal::NotFound),
        (&admin, web.clone(), 8081, ForwardRefusal::NoSuchPort),
    ] {
        let label = target.label(port);
        let (started, _) = session.start(kube, target, port).await;
        assert_eq!(started, Started::Refused { reason }, "{label}");
        assert!(session.forwards.is_empty());
    }
    assert!(none_on_server(&cluster).await);
    println!(
        "PASS refused: view account Forbidden, missing service NotFound, port 8081 NoSuchPort"
    );

    // The pod goes away. kubectl 1.37 kept running for 30 seconds and ended at the next
    // connection, which fails; then the tunnel and the entry go with it.
    let (started, mut ended) = session.start(&admin, lone.clone(), 80).await;
    let Started::Open { forward } = started else {
        panic!("{started:?}");
    };
    assert!(http_get(forward.local_port).await.contains("nginx"));
    cluster.kube(&format!("-n {NAMESPACE} delete pod lone --wait=false"));
    let mut end = ending(&mut ended, Duration::from_secs(30)).await;
    let mut needed_a_connection = false;
    if end.is_none() {
        needed_a_connection = true;
        let _ = TcpStream::connect(("127.0.0.1", forward.local_port)).await;
        end = ending(&mut ended, Duration::from_secs(15)).await;
    }
    let end = end.expect("the forward did not end with its pod");
    assert!(
        matches!(end, Ending::Exited { .. } | Ending::Lost { .. }),
        "{end:?}"
    );
    assert!(session.forwards.is_empty());
    assert!(none_on_server(&cluster).await, "kubectl left running");
    assert!(
        TcpStream::connect(("127.0.0.1", forward.local_port))
            .await
            .is_err()
    );
    println!(
        "PASS deleting pod/lone ended the forward ({end:?}; needed a connection: {needed_a_connection})"
    );

    // The whole connection drops while a forward is open.
    let (started, mut ended) = session.start(&admin, web.clone(), 80).await;
    assert!(matches!(started, Started::Open { .. }), "{started:?}");
    assert!(on_server(&cluster) > 0);
    session
        .connections
        .control(&session.id)
        .unwrap()
        .stop
        .send(true)
        .unwrap();
    assert!(
        ending(&mut ended, Duration::from_secs(15)).await.is_some(),
        "no end after the connection dropped"
    );
    assert!(session.forwards.is_empty());
    assert!(
        none_on_server(&cluster).await,
        "kubectl left running after the connection dropped"
    );
    println!("PASS dropping the connection removed kubectl on the server");

    cluster.shell(&format!("rm -f {viewer}"));
    cluster.kube(&format!(
        "delete namespace {NAMESPACE} --ignore-not-found --wait=false"
    ));
}

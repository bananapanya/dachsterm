//! `kube_port_forward_ports`: the ports to offer when a service's or pod's port is opened on this
//! PC (design IX.4). The snapshot has none (`KubeService` holds no ports), so the one target is read
//! when its menu item is chosen.
use super::{
    link_of,
    port_forward::{Target, TargetKind},
    runner::{Kubectl, Link},
    settings::KubeSettings,
    slots::Slots,
    state::KubeState,
};
use crate::ui_text::MessageKey as Msg;
use crate::{
    AppState,
    remote_exec::{Limits, quote},
    storage::Result,
};
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;
use tauri::State;

const LIMITS: Limits = Limits {
    timeout: Duration::from_secs(15),
    max_output: 4 * 1024 * 1024,
};
const MAX_PORTS: usize = 64;

/// A port to offer. `note` is the container port or the container's name, for telling ports apart.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetPort {
    port: u16,
    name: String,
    note: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PortsRead {
    Ready { ports: Vec<TargetPort> },
    Blocked { state: KubeState },
}

fn text(value: &Value, key: &str) -> String {
    let text = match value.get(key) {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        _ => String::new(),
    };
    text.chars().filter(|c| !c.is_control()).take(63).collect()
}

/// port-forward carries TCP only, so other protocols are left out.
fn is_tcp(value: &Value) -> bool {
    value
        .get("protocol")
        .and_then(Value::as_str)
        .is_none_or(|protocol| protocol == "TCP")
}

fn number(value: &Value, key: &str) -> Option<u16> {
    let port = u16::try_from(value.get(key)?.as_u64()?).ok()?;
    (port != 0).then_some(port)
}

fn ports_of(kind: TargetKind, object: &Value) -> Vec<TargetPort> {
    let mut ports = Vec::new();
    match kind {
        TargetKind::Service => {
            for item in object["spec"]["ports"].as_array().into_iter().flatten() {
                if let (true, Some(port)) = (is_tcp(item), number(item, "port")) {
                    let target = text(item, "targetPort");
                    ports.push(TargetPort {
                        port,
                        name: text(item, "name"),
                        note: if target.is_empty() || target == port.to_string() {
                            String::new()
                        } else {
                            format!("→ {target}")
                        },
                    });
                }
            }
        }
        TargetKind::Pod => {
            for container in object["spec"]["containers"]
                .as_array()
                .into_iter()
                .flatten()
            {
                for item in container["ports"].as_array().into_iter().flatten() {
                    if let (true, Some(port)) = (is_tcp(item), number(item, "containerPort")) {
                        ports.push(TargetPort {
                            port,
                            name: text(item, "name"),
                            note: text(container, "name"),
                        });
                    }
                }
            }
        }
    }
    ports.dedup_by(|a, b| a.port == b.port);
    ports.truncate(MAX_PORTS);
    ports
}

#[tauri::command]
pub async fn kube_port_forward_ports(
    state: State<'_, AppState>,
    slots: State<'_, Slots>,
    id: String,
    kube: KubeSettings,
    target: Target,
) -> Result<PortsRead> {
    let link = link_of(&state, &id)?;
    link.check(&kube)?;
    target.check()?;
    let slot = slots.for_connection(&id);
    let _turn = slot
        .acquire_owned()
        .await
        .map_err(|_| Msg::NATIVE_KUBE_FAILED_TO_START_LOOKUP.to_string())?;
    Ok(read(&link, &kube, &target).await)
}

/// One `kubectl get` of the target, through the connection or on this computer.
pub(super) async fn read(link: &Link, kube: &KubeSettings, target: &Target) -> PortsRead {
    let kubectl = Kubectl {
        command: &kube.kubectl,
        kubeconfig: &kube.kubeconfig,
    };
    let args = format!(
        "get {} {} -n {} -o json",
        target.kind.resource(),
        quote(&target.name),
        quote(&target.namespace)
    );
    let command = kubectl.cluster(&kube.context, &args);
    let runner = link.runner(kube);
    match runner.kubectl_bounded(&command, LIMITS).await {
        Err(state) => PortsRead::Blocked { state },
        Ok(output) => match serde_json::from_slice::<Value>(&output.stdout) {
            Ok(object) => PortsRead::Ready {
                ports: ports_of(target.kind, &object),
            },
            Err(_) => PortsRead::Blocked {
                state: KubeState::Unknown {
                    message: Msg::NATIVE_DETAIL_KUBECTL_OUTPUT_FORMAT_DOES_NOT.into(),
                },
            },
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_service_offers_its_tcp_ports_with_the_container_port_beside() {
        let service = serde_json::json!({"spec": {"ports": [
            {"name": "http", "port": 80, "targetPort": 80, "protocol": "TCP"},
            {"name": "alt", "port": 9090, "targetPort": 8080},
            {"name": "named", "port": 8443, "targetPort": "https"},
            {"name": "dns", "port": 53, "protocol": "UDP"},
            {"port": 0},
        ]}});
        let ports = ports_of(TargetKind::Service, &service);
        let shown: Vec<_> = ports
            .iter()
            .map(|p| (p.port, p.name.as_str(), p.note.as_str()))
            .collect();
        assert_eq!(
            shown,
            [
                (80, "http", ""),
                (9090, "alt", "→ 8080"),
                (8443, "named", "→ https")
            ]
        );
    }

    #[test]
    fn a_pod_offers_its_declared_container_ports() {
        let pod = serde_json::json!({"spec": {"containers": [
            {"name": "app", "ports": [{"containerPort": 8080, "name": "web"}]},
            {"name": "sidecar"},
            {"name": "metrics", "ports": [{"containerPort": 9100, "protocol": "TCP"},
                                         {"containerPort": 9101, "protocol": "SCTP"}]},
        ]}});
        let ports = ports_of(TargetKind::Pod, &pod);
        let shown: Vec<_> = ports
            .iter()
            .map(|p| (p.port, p.name.as_str(), p.note.as_str()))
            .collect();
        assert_eq!(shown, [(8080, "web", "app"), (9100, "", "metrics")]);
        assert!(ports_of(TargetKind::Pod, &serde_json::json!({})).is_empty());
    }
}

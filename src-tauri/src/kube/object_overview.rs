//! The overview tab of a workload's or a node's panel (KV.4): what its own object says, read from
//! `kubectl get -o json`. Text is bounded like a pod's (`detail.rs`); nothing here asks the cluster.
use super::{
    detail::{amount, list, message_at, text_at},
    quantity::{cpu_millis, memory_bytes},
    snapshot::text,
};
use serde::Serialize;
use serde_json::Value;

/// A label key or value as the API server allows them. Anything else is not put on a command line.
fn label_text(text: &str, key: bool) -> bool {
    text.len() <= 317
        && (!key || !text.is_empty())
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') || (key && c == '/'))
}

/// `matchLabels` and `matchExpressions` as `kubectl -l` reads them, one requirement each.
/// `None` when a part could not be written back as a selector.
pub fn selector_requirements(selector: &Value) -> Option<Vec<String>> {
    let mut parts = Vec::new();
    if let Some(labels) = selector.pointer("/matchLabels").and_then(Value::as_object) {
        for (key, value) in labels {
            let value = value.as_str()?;
            (label_text(key, true) && label_text(value, false)).then_some(())?;
            parts.push(format!("{key}={value}"));
        }
    }
    for expression in list(selector, "/matchExpressions") {
        let key = expression.pointer("/key").and_then(Value::as_str)?;
        label_text(key, true).then_some(())?;
        let values = list(expression, "/values")
            .iter()
            .map(|value| value.as_str().filter(|text| label_text(text, false)))
            .collect::<Option<Vec<_>>>()?
            .join(",");
        parts.push(
            match expression.pointer("/operator").and_then(Value::as_str)? {
                "In" => format!("{key} in ({values})"),
                "NotIn" => format!("{key} notin ({values})"),
                "Exists" => key.to_string(),
                "DoesNotExist" => format!("!{key}"),
                _ => return None,
            },
        );
    }
    Some(parts)
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Condition {
    condition_type: String,
    status: String,
    reason: String,
    message: String,
    changed: String,
}

fn conditions(value: &Value) -> Vec<Condition> {
    list(value, "/status/conditions")
        .iter()
        .map(|item| Condition {
            condition_type: text_at(item, "/type"),
            status: text_at(item, "/status"),
            reason: text_at(item, "/reason"),
            message: message_at(item, "/message"),
            changed: text_at(item, "/lastTransitionTime"),
        })
        .collect()
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateContainer {
    name: String,
    image: String,
    init: bool,
    cpu_request: Option<u64>,
    memory_request: Option<u64>,
    cpu_limit: Option<u64>,
    memory_limit: Option<u64>,
}

fn template_containers(value: &Value) -> Vec<TemplateContainer> {
    let read = |pointer: &str, init: bool| {
        list(value, pointer)
            .iter()
            .map(move |spec| TemplateContainer {
                name: text_at(spec, "/name"),
                image: text_at(spec, "/image"),
                init,
                cpu_request: amount(spec, "/resources/requests/cpu", cpu_millis),
                memory_request: amount(spec, "/resources/requests/memory", memory_bytes),
                cpu_limit: amount(spec, "/resources/limits/cpu", cpu_millis),
                memory_limit: amount(spec, "/resources/limits/memory", memory_bytes),
            })
    };
    read("/spec/template/spec/initContainers", true)
        .chain(read("/spec/template/spec/containers", false))
        .collect()
}

/// Counts the kind has. A status count the API server left out is zero, as in `kubectl get`.
#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Replicas {
    desired: Option<u64>,
    current: Option<u64>,
    ready: Option<u64>,
    updated: Option<u64>,
    available: Option<u64>,
    unavailable: Option<u64>,
    misscheduled: Option<u64>,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rollout {
    strategy: String,
    max_surge: String,
    max_unavailable: String,
    partition: Option<u64>,
    paused: bool,
    revision: String,
    current_revision: String,
    update_revision: String,
    generation: Option<u64>,
    observed_generation: Option<u64>,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobProgress {
    completions: Option<u64>,
    parallelism: Option<u64>,
    active: u64,
    succeeded: u64,
    failed: u64,
    backoff_limit: Option<u64>,
    suspended: bool,
    started: String,
    finished: String,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum WorkloadKind {
    Deployment,
    StatefulSet,
    DaemonSet,
    ReplicaSet,
    Job,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkloadOverview {
    /// Not `kind`: that is the tag of the answer this travels in.
    object_kind: String,
    namespace: String,
    name: String,
    uid: String,
    created: String,
    deleting: bool,
    owner_kind: String,
    owner_name: String,
    replicas: Replicas,
    rollout: Rollout,
    job: Option<JobProgress>,
    /// `None` when the selector could not be written as `kubectl -l` takes it.
    selector: Option<Vec<String>>,
    conditions: Vec<Condition>,
    containers: Vec<TemplateContainer>,
}

fn number(value: &Value, pointer: &str) -> Option<u64> {
    value.pointer(pointer).and_then(Value::as_u64)
}

fn status_count(value: &Value, field: &str) -> Option<u64> {
    Some(number(value, &format!("/status/{field}")).unwrap_or(0))
}

/// `maxSurge` and the like are a number or a percentage.
fn int_or_text(value: &Value, pointer: &str) -> String {
    match value.pointer(pointer) {
        Some(Value::Number(number)) => number.to_string(),
        Some(Value::String(_)) => text_at(value, pointer),
        _ => String::new(),
    }
}

fn replicas(value: &Value, kind: WorkloadKind) -> Replicas {
    let count = |field: &str| status_count(value, field);
    let desired = number(value, "/spec/replicas");
    match kind {
        WorkloadKind::Deployment => Replicas {
            desired,
            current: count("replicas"),
            ready: count("readyReplicas"),
            updated: count("updatedReplicas"),
            available: count("availableReplicas"),
            unavailable: count("unavailableReplicas"),
            misscheduled: None,
        },
        WorkloadKind::StatefulSet => Replicas {
            desired,
            current: count("replicas"),
            ready: count("readyReplicas"),
            updated: count("updatedReplicas"),
            available: count("availableReplicas"),
            ..Replicas::default()
        },
        WorkloadKind::DaemonSet => Replicas {
            desired: count("desiredNumberScheduled"),
            current: count("currentNumberScheduled"),
            ready: count("numberReady"),
            updated: count("updatedNumberScheduled"),
            available: count("numberAvailable"),
            unavailable: count("numberUnavailable"),
            misscheduled: count("numberMisscheduled"),
        },
        WorkloadKind::ReplicaSet => Replicas {
            desired,
            current: count("replicas"),
            ready: count("readyReplicas"),
            available: count("availableReplicas"),
            ..Replicas::default()
        },
        WorkloadKind::Job => Replicas {
            ready: number(value, "/status/ready"),
            ..Replicas::default()
        },
    }
}

fn rollout(value: &Value, kind: WorkloadKind) -> Rollout {
    let strategy = match kind {
        WorkloadKind::Deployment => "/spec/strategy",
        WorkloadKind::StatefulSet | WorkloadKind::DaemonSet => "/spec/updateStrategy",
        WorkloadKind::ReplicaSet | WorkloadKind::Job => "",
    };
    // A kind without a strategy reads paths at the top, which no such object has.
    let at = |field: &str| format!("{strategy}{field}");
    Rollout {
        strategy: text_at(value, &at("/type")),
        max_surge: int_or_text(value, &at("/rollingUpdate/maxSurge")),
        max_unavailable: int_or_text(value, &at("/rollingUpdate/maxUnavailable")),
        partition: number(value, &at("/rollingUpdate/partition")),
        paused: value
            .pointer("/spec/paused")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        revision: text_at(
            value,
            "/metadata/annotations/deployment.kubernetes.io~1revision",
        ),
        current_revision: text_at(value, "/status/currentRevision"),
        update_revision: text_at(value, "/status/updateRevision"),
        generation: number(value, "/metadata/generation"),
        observed_generation: number(value, "/status/observedGeneration"),
    }
}

fn job(value: &Value) -> JobProgress {
    JobProgress {
        completions: number(value, "/spec/completions"),
        parallelism: number(value, "/spec/parallelism"),
        active: number(value, "/status/active").unwrap_or(0),
        succeeded: number(value, "/status/succeeded").unwrap_or(0),
        failed: number(value, "/status/failed").unwrap_or(0),
        backoff_limit: number(value, "/spec/backoffLimit"),
        suspended: value
            .pointer("/spec/suspend")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        started: text_at(value, "/status/startTime"),
        finished: text_at(value, "/status/completionTime"),
    }
}

pub fn workload_overview(value: &Value, kind: WorkloadKind) -> WorkloadOverview {
    let owner = list(value, "/metadata/ownerReferences").first();
    WorkloadOverview {
        object_kind: text_at(value, "/kind"),
        namespace: text_at(value, "/metadata/namespace"),
        name: text_at(value, "/metadata/name"),
        uid: text_at(value, "/metadata/uid"),
        created: text_at(value, "/metadata/creationTimestamp"),
        deleting: value.pointer("/metadata/deletionTimestamp").is_some(),
        owner_kind: owner.map_or_else(String::new, |owner| text_at(owner, "/kind")),
        owner_name: owner.map_or_else(String::new, |owner| text_at(owner, "/name")),
        replicas: replicas(value, kind),
        rollout: rollout(value, kind),
        job: (kind == WorkloadKind::Job).then(|| job(value)),
        selector: value
            .pointer("/spec/selector")
            .and_then(selector_requirements),
        conditions: conditions(value),
        containers: template_containers(value),
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Taint {
    key: String,
    value: String,
    effect: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeAddress {
    address_type: String,
    address: String,
}

/// How the screen formats a resource: millicores, bytes, or a plain count such as `pods`.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Measure {
    Cpu,
    Bytes,
    Count,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeResource {
    name: String,
    measure: Measure,
    capacity: Option<u64>,
    allocatable: Option<u64>,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeInfo {
    kubelet: String,
    os_image: String,
    kernel: String,
    runtime: String,
    architecture: String,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeOverview {
    name: String,
    uid: String,
    created: String,
    deleting: bool,
    unschedulable: bool,
    roles: Vec<String>,
    addresses: Vec<NodeAddress>,
    conditions: Vec<Condition>,
    taints: Vec<Taint>,
    resources: Vec<NodeResource>,
    info: NodeInfo,
}

fn measure_of(name: &str) -> Measure {
    match name {
        "cpu" => Measure::Cpu,
        "memory" | "ephemeral-storage" => Measure::Bytes,
        _ if name.starts_with("hugepages-") => Measure::Bytes,
        _ => Measure::Count,
    }
}

fn resource_amount(text: &str, measure: Measure) -> Option<u64> {
    match measure {
        Measure::Cpu => cpu_millis(text),
        Measure::Bytes => memory_bytes(text),
        Measure::Count => text.parse().ok(),
    }
}

const MAX_RESOURCES: usize = 32;

/// The four every node has come first, then extended resources such as GPUs by name.
fn resources(node: &Value) -> Vec<NodeResource> {
    let names = |pointer: &str| {
        node.pointer(pointer)
            .and_then(Value::as_object)
            .map(|found| found.keys().cloned().collect::<Vec<_>>())
            .unwrap_or_default()
    };
    let mut all = names("/status/capacity");
    all.extend(names("/status/allocatable"));
    all.sort_by_key(|name| {
        let rank = ["cpu", "memory", "pods", "ephemeral-storage"]
            .iter()
            .position(|known| known == name)
            .unwrap_or(4);
        (rank, name.clone())
    });
    all.dedup();
    all.truncate(MAX_RESOURCES);
    all.into_iter()
        .map(|name| {
            let measure = measure_of(&name);
            let at = |side: &str| {
                node.pointer(&format!("/status/{side}"))
                    .and_then(|found| found.get(&name))
                    .and_then(Value::as_str)
                    .and_then(|text| resource_amount(text, measure))
            };
            NodeResource {
                capacity: at("capacity"),
                allocatable: at("allocatable"),
                name: text(&name),
                measure,
            }
        })
        .collect()
}

fn roles(node: &Value) -> Vec<String> {
    const PREFIX: &str = "node-role.kubernetes.io/";
    let Some(labels) = node.pointer("/metadata/labels").and_then(Value::as_object) else {
        return Vec::new();
    };
    let mut found: Vec<String> = labels
        .keys()
        .filter_map(|key| key.strip_prefix(PREFIX))
        .filter(|role| !role.is_empty())
        .map(text)
        .collect();
    if let Some(role) = labels.get("kubernetes.io/role").and_then(Value::as_str) {
        found.push(text(role));
    }
    found.sort();
    found.dedup();
    found
}

pub fn node_overview(node: &Value) -> NodeOverview {
    NodeOverview {
        name: text_at(node, "/metadata/name"),
        uid: text_at(node, "/metadata/uid"),
        created: text_at(node, "/metadata/creationTimestamp"),
        deleting: node.pointer("/metadata/deletionTimestamp").is_some(),
        unschedulable: node
            .pointer("/spec/unschedulable")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        roles: roles(node),
        addresses: list(node, "/status/addresses")
            .iter()
            .map(|item| NodeAddress {
                address_type: text_at(item, "/type"),
                address: text_at(item, "/address"),
            })
            .collect(),
        conditions: conditions(node),
        taints: list(node, "/spec/taints")
            .iter()
            .map(|item| Taint {
                key: text_at(item, "/key"),
                value: text_at(item, "/value"),
                effect: text_at(item, "/effect"),
            })
            .collect(),
        resources: resources(node),
        info: NodeInfo {
            kubelet: text_at(node, "/status/nodeInfo/kubeletVersion"),
            os_image: text_at(node, "/status/nodeInfo/osImage"),
            kernel: text_at(node, "/status/nodeInfo/kernelVersion"),
            runtime: text_at(node, "/status/nodeInfo/containerRuntimeVersion"),
            architecture: text_at(node, "/status/nodeInfo/architecture"),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// The shape `kubectl get deployment -o json` gives, with made-up names.
    fn deployment() -> Value {
        json!({
            "kind": "Deployment",
            "metadata": {
                "namespace": "web", "name": "api", "uid": "d1", "generation": 4,
                "creationTimestamp": "2026-11-08T10:00:00Z",
                "annotations": { "deployment.kubernetes.io/revision": "3" }
            },
            "spec": {
                "replicas": 3,
                "selector": {
                    "matchLabels": { "app": "api" },
                    "matchExpressions": [{ "key": "tier", "operator": "In", "values": ["front", "edge"] }]
                },
                "strategy": { "type": "RollingUpdate", "rollingUpdate": { "maxSurge": "25%", "maxUnavailable": 0 } },
                "template": { "spec": {
                    "initContainers": [{ "name": "migrate", "image": "api-migrate:3" }],
                    "containers": [{ "name": "main", "image": "api:3",
                        "resources": { "requests": { "cpu": "250m", "memory": "64Mi" } } }]
                } }
            },
            "status": {
                "observedGeneration": 4, "replicas": 4, "updatedReplicas": 2,
                "readyReplicas": 3, "availableReplicas": 3, "unavailableReplicas": 1,
                "conditions": [
                    { "type": "Available", "status": "True", "reason": "MinimumReplicasAvailable",
                      "lastTransitionTime": "2026-11-08T10:01:00Z" },
                    { "type": "Progressing", "status": "True", "reason": "ReplicaSetUpdated",
                      "message": "ReplicaSet \"api-7f9c\" is progressing." }
                ]
            }
        })
    }

    #[test]
    fn a_deployment_reads_its_counts_strategy_and_template() {
        let overview = workload_overview(&deployment(), WorkloadKind::Deployment);
        assert_eq!(overview.object_kind, "Deployment");
        assert_eq!(overview.replicas.desired, Some(3));
        assert_eq!(overview.replicas.updated, Some(2));
        assert_eq!(overview.replicas.unavailable, Some(1));
        assert_eq!(overview.replicas.misscheduled, None);
        assert_eq!(overview.rollout.strategy, "RollingUpdate");
        assert_eq!(overview.rollout.max_surge, "25%");
        assert_eq!(overview.rollout.max_unavailable, "0");
        assert_eq!(overview.rollout.revision, "3");
        assert_eq!(overview.rollout.observed_generation, Some(4));
        assert_eq!(
            overview.selector.as_deref(),
            Some(&["app=api".to_string(), "tier in (front,edge)".to_string()][..])
        );
        assert_eq!(overview.conditions[1].reason, "ReplicaSetUpdated");
        assert_eq!(overview.containers.len(), 2);
        assert!(overview.containers[0].init);
        assert_eq!(overview.containers[1].cpu_request, Some(250));
        assert!(overview.job.is_none());
    }

    #[test]
    fn missing_status_counts_read_as_zero() {
        let value = json!({ "kind": "StatefulSet", "spec": { "replicas": 2,
            "updateStrategy": { "type": "RollingUpdate", "rollingUpdate": { "partition": 1 } } },
            "status": { "currentRevision": "db-1", "updateRevision": "db-2" } });
        let overview = workload_overview(&value, WorkloadKind::StatefulSet);
        assert_eq!(overview.replicas.ready, Some(0));
        assert_eq!(overview.replicas.unavailable, None);
        assert_eq!(overview.rollout.partition, Some(1));
        assert_eq!(overview.rollout.update_revision, "db-2");
        assert_eq!(overview.selector, None);
    }

    #[test]
    fn a_daemon_set_counts_scheduled_nodes() {
        let value = json!({ "kind": "DaemonSet",
            "spec": { "updateStrategy": { "type": "OnDelete" } },
            "status": { "desiredNumberScheduled": 3, "numberReady": 2, "numberMisscheduled": 1 } });
        let overview = workload_overview(&value, WorkloadKind::DaemonSet);
        assert_eq!(overview.replicas.desired, Some(3));
        assert_eq!(overview.replicas.ready, Some(2));
        assert_eq!(overview.replicas.misscheduled, Some(1));
        assert_eq!(overview.replicas.updated, Some(0));
        assert_eq!(overview.rollout.strategy, "OnDelete");
    }

    #[test]
    fn a_job_reads_its_progress_and_its_cron_job() {
        let value = json!({ "kind": "Job",
            "metadata": { "ownerReferences": [{ "kind": "CronJob", "name": "nightly" }] },
            "spec": { "completions": 1, "parallelism": 1, "backoffLimit": 6,
                "selector": { "matchLabels": { "batch.kubernetes.io/controller-uid": "j-1" } } },
            "status": { "failed": 2, "startTime": "2026-11-08T03:00:00Z",
                "conditions": [{ "type": "Failed", "status": "True", "reason": "BackoffLimitExceeded" }] } });
        let overview = workload_overview(&value, WorkloadKind::Job);
        let job = overview.job.as_ref().unwrap();
        assert_eq!(job.failed, 2);
        assert_eq!(job.succeeded, 0);
        assert_eq!(job.backoff_limit, Some(6));
        assert_eq!(overview.owner_kind, "CronJob");
        assert_eq!(overview.rollout.strategy, "");
        assert_eq!(
            overview.selector.unwrap(),
            ["batch.kubernetes.io/controller-uid=j-1"]
        );
    }

    #[test]
    fn selectors_are_written_the_way_kubectl_reads_them() {
        let requirements = |selector: Value| selector_requirements(&selector);
        assert_eq!(
            requirements(json!({ "matchExpressions": [
                { "key": "a", "operator": "NotIn", "values": ["x"] },
                { "key": "b", "operator": "Exists" },
                { "key": "c", "operator": "DoesNotExist" }
            ] })),
            Some(vec!["a notin (x)".into(), "b".into(), "!c".into()])
        );
        assert_eq!(requirements(json!({})), Some(Vec::new()));
        // Nothing that could change what the selector means reaches the command line.
        assert_eq!(
            requirements(json!({ "matchLabels": { "app": "a,b" } })),
            None
        );
        assert_eq!(
            requirements(json!({ "matchLabels": { "app x": "a" } })),
            None
        );
        assert_eq!(
            requirements(json!({ "matchExpressions": [{ "key": "a", "operator": "Near" }] })),
            None
        );
    }

    #[test]
    fn a_node_reads_conditions_taints_and_resources() {
        let node = json!({
            "metadata": { "name": "n1", "uid": "n-1", "labels": {
                "node-role.kubernetes.io/control-plane": "", "kubernetes.io/hostname": "n1" } },
            "spec": { "unschedulable": true,
                "taints": [{ "key": "node.kubernetes.io/unschedulable", "effect": "NoSchedule" }] },
            "status": {
                "capacity": { "cpu": "8", "memory": "16Gi", "pods": "110", "nvidia.com/gpu": "2" },
                "allocatable": { "cpu": "7500m", "memory": "15Gi", "pods": "110", "nvidia.com/gpu": "2" },
                "addresses": [{ "type": "InternalIP", "address": "172.18.0.2" }],
                "conditions": [
                    { "type": "MemoryPressure", "status": "False", "reason": "KubeletHasSufficientMemory" },
                    { "type": "Ready", "status": "True", "reason": "KubeletReady" }
                ],
                "nodeInfo": { "kubeletVersion": "v1.33.1", "architecture": "amd64" }
            }
        });
        let overview = node_overview(&node);
        assert!(overview.unschedulable);
        assert_eq!(overview.roles, ["control-plane"]);
        assert_eq!(overview.taints[0].effect, "NoSchedule");
        assert_eq!(overview.addresses[0].address, "172.18.0.2");
        assert_eq!(overview.conditions[1].condition_type, "Ready");
        assert_eq!(overview.info.kubelet, "v1.33.1");
        let names: Vec<_> = overview.resources.iter().map(|r| r.name.as_str()).collect();
        assert_eq!(names, ["cpu", "memory", "pods", "nvidia.com/gpu"]);
        assert_eq!(overview.resources[0].allocatable, Some(7500));
        assert_eq!(
            overview.resources[1].capacity,
            Some(16 * 1024 * 1024 * 1024)
        );
        assert_eq!(overview.resources[2].measure, Measure::Count);
        assert_eq!(overview.resources[3].allocatable, Some(2));
    }
}

//! `kube_object_detail`: the panel beside the tree for a workload or a node row (KV.4). It reads
//! the same way a pod's panel does (`detail.rs`): one kubectl read per tab, bounded and shown as
//! text. Secret objects are never read.
use super::{
    detail::{PodEvent, events_of, malformed, parsed, run},
    object_overview::{
        NodeOverview, WorkloadKind, WorkloadOverview, node_overview, selector_requirements,
        workload_overview,
    },
    quantity::{cpu_millis, memory_bytes},
    runner::Runner,
    settings::{KubeSettings, check_namespace, check_node, check_pod},
    snapshot::{count, decode, fields, records, shown, text},
    state::KubeState,
    templates,
};
use crate::remote_exec::quote;
use crate::storage::Result;
use crate::ui_text::MessageKey as Msg;
use serde::{Deserialize, Serialize};

/// A node runs about 110 pods by default; this leaves room and still bounds the screen.
const MAX_PODS: usize = 1000;

/// What the tree has rows for. A CronJob has none: its pods hang under the Job it made.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ObjectKind {
    Deployment,
    StatefulSet,
    DaemonSet,
    ReplicaSet,
    Job,
    Node,
}

impl ObjectKind {
    fn resource(self) -> &'static str {
        match self {
            ObjectKind::Deployment => "deployment",
            ObjectKind::StatefulSet => "statefulset",
            ObjectKind::DaemonSet => "daemonset",
            ObjectKind::ReplicaSet => "replicaset",
            ObjectKind::Job => "job",
            ObjectKind::Node => "node",
        }
    }

    /// The `kind` an event's `involvedObject` and a pod's owner reference carry.
    fn api_kind(self) -> &'static str {
        match self {
            ObjectKind::Deployment => "Deployment",
            ObjectKind::StatefulSet => "StatefulSet",
            ObjectKind::DaemonSet => "DaemonSet",
            ObjectKind::ReplicaSet => "ReplicaSet",
            ObjectKind::Job => "Job",
            ObjectKind::Node => "Node",
        }
    }

    fn workload(self) -> Option<WorkloadKind> {
        Some(match self {
            ObjectKind::Deployment => WorkloadKind::Deployment,
            ObjectKind::StatefulSet => WorkloadKind::StatefulSet,
            ObjectKind::DaemonSet => WorkloadKind::DaemonSet,
            ObjectKind::ReplicaSet => WorkloadKind::ReplicaSet,
            ObjectKind::Job => WorkloadKind::Job,
            ObjectKind::Node => return None,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ObjectDetailKind {
    Overview,
    Pods,
    Events,
    Yaml,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ObjectRef {
    kind: ObjectKind,
    /// Empty for a node, which belongs to no namespace.
    namespace: String,
    name: String,
}

impl ObjectRef {
    pub fn check(&self) -> Result<()> {
        if self.kind == ObjectKind::Node {
            return check_node(&self.name);
        }
        if self.namespace.is_empty() {
            return Err(Msg::NATIVE_ACTION_TARGET_NAMESPACE_IS_REQUIRED.into());
        }
        check_namespace(&self.namespace)?;
        check_pod(&self.name)
            .map_err(|_| Msg::NATIVE_ACTION_THE_WORKLOAD_NAME_IS_INVALID.to_string())
    }
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PodRow {
    namespace: String,
    name: String,
    node: String,
    phase: String,
    reason: String,
    created: String,
    deleting: bool,
    ready: u32,
    total: u32,
    restarts: u32,
    cpu_request: Option<u64>,
    memory_request: Option<u64>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PodList {
    /// The one namespace a node's pods were read from, or empty for every namespace.
    namespace_only: String,
    truncated: bool,
    items: Vec<PodRow>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ObjectData {
    Workload(Box<WorkloadOverview>),
    Node(Box<NodeOverview>),
    Pods(PodList),
    Events { items: Vec<PodEvent> },
    Yaml { text: String },
}

#[derive(Debug, PartialEq, Serialize)]
pub struct ObjectDetail {
    state: KubeState,
    data: Option<ObjectData>,
}

/// Who made a pod, so a selector that also matches someone else's pods lists only this object's.
struct Owner<'a> {
    kind: &'a str,
    name: &'a str,
    template_hash: &'a str,
}

fn owned_by(owner: &Owner<'_>, target: &ObjectRef) -> bool {
    match target.kind {
        // A Deployment's pods belong to its ReplicaSets, named after it and the template's hash.
        ObjectKind::Deployment => {
            owner.kind == "ReplicaSet"
                && !owner.template_hash.is_empty()
                && owner.name == format!("{}-{}", target.name, owner.template_hash)
        }
        ObjectKind::Node => true,
        kind => owner.kind == kind.api_kind() && owner.name == target.name,
    }
}

fn add(total: &mut Option<u64>, value: &str, read: fn(&str) -> Option<u64>) {
    if let Some(amount) = read(&text(value)) {
        *total = Some(total.unwrap_or(0) + amount);
    }
}

fn pod_row(line: &str, target: &ObjectRef) -> Option<Option<PodRow>> {
    let [
        namespace,
        name,
        node,
        phase,
        reason,
        created,
        deleting,
        owners,
        hash,
        total,
        statuses,
        requests,
    ] = fields::<12>(line)?;
    let (owner_kind, owner_name) = owners
        .split(',')
        .next()
        .and_then(|owner| owner.split_once('/'))
        .unwrap_or_default();
    let owner = Owner {
        kind: owner_kind,
        name: owner_name,
        template_hash: if hash == "<no value>" { "" } else { hash },
    };
    if !owned_by(&owner, target) {
        return Some(None);
    }
    let mut row = PodRow {
        namespace: text(namespace),
        name: text(name),
        node: text(node),
        phase: text(phase),
        reason: text(&decode(reason)),
        created: text(created),
        deleting: !shown(deleting, 1).is_empty(),
        total: count(total)?,
        ..PodRow::default()
    };
    for status in statuses.split('|').filter(|item| !item.is_empty()) {
        let (ready, restarts) = status.split_once(';')?;
        row.ready += u32::from(ready.eq_ignore_ascii_case("true"));
        row.restarts = row.restarts.saturating_add(count(restarts)?);
    }
    for request in requests.split('|').filter(|item| !item.is_empty()) {
        let (cpu, memory) = request.split_once(';')?;
        add(&mut row.cpu_request, cpu, cpu_millis);
        add(&mut row.memory_request, memory, memory_bytes);
    }
    Some(Some(row))
}

fn pod_list(text: &str, target: &ObjectRef, namespace_only: &str) -> Option<PodList> {
    let mut items = Vec::new();
    for line in records(text) {
        items.extend(pod_row(line, target)?);
    }
    items.sort_by(|a, b| (&a.namespace, &a.name).cmp(&(&b.namespace, &b.name)));
    let truncated = items.len() > MAX_PODS;
    items.truncate(MAX_PODS);
    Some(PodList {
        namespace_only: namespace_only.into(),
        truncated,
        items,
    })
}

/// `-n <namespace>`, or every namespace for a node when the settings name none.
fn scope(namespace: &str) -> String {
    if namespace.is_empty() {
        "-A".into()
    } else {
        format!("-n {}", quote(namespace))
    }
}

/// Events about one object, Normal and Warning alike. Shared with a pod's panel.
pub(super) fn events_args(scope: &str, kind: &str, name: &str) -> String {
    format!(
        "get events {scope} --field-selector {} -o go-template={}",
        quote(&format!(
            "involvedObject.kind={kind},involvedObject.name={name}"
        )),
        quote(templates::POD_EVENTS),
    )
}

fn object_args(target: &ObjectRef, output: &str) -> String {
    let namespace = if target.kind == ObjectKind::Node {
        String::new()
    } else {
        format!(" -n {}", quote(&target.namespace))
    };
    format!(
        "get {} {}{namespace} -o {output}",
        target.kind.resource(),
        quote(&target.name)
    )
}

/// A node's events and pods follow the settings' namespace, like the tree they were opened from.
fn read_scope<'a>(target: &'a ObjectRef, kube: &'a KubeSettings) -> &'a str {
    if target.kind == ObjectKind::Node {
        &kube.namespace
    } else {
        &target.namespace
    }
}

fn pods_args(target: &ObjectRef, kube: &KubeSettings, selector: &[String]) -> String {
    let filter = if target.kind == ObjectKind::Node {
        format!(
            "--field-selector {}",
            quote(&format!("spec.nodeName={}", target.name))
        )
    } else {
        format!("-l {}", quote(&selector.join(",")))
    };
    format!(
        "get pods {} {filter} -o go-template={}",
        scope(read_scope(target, kube)),
        quote(templates::OBJECT_PODS)
    )
}

async fn object_json(
    runner: &Runner<'_>,
    kube: &KubeSettings,
    target: &ObjectRef,
) -> std::result::Result<serde_json::Value, KubeState> {
    let stdout = run(runner, kube, &object_args(target, "json")).await?;
    parsed(&stdout).ok_or_else(malformed)
}

async fn pods(
    runner: &Runner<'_>,
    kube: &KubeSettings,
    target: &ObjectRef,
) -> std::result::Result<PodList, KubeState> {
    let mut selector = Vec::new();
    if target.kind != ObjectKind::Node {
        let object = object_json(runner, kube, target).await?;
        selector = object
            .pointer("/spec/selector")
            .and_then(selector_requirements)
            .filter(|found| !found.is_empty())
            .ok_or_else(|| KubeState::Unknown {
                message: Msg::NATIVE_OBJECT_DETAIL_NO_SELECTOR_TO_LIST_PODS.into(),
            })?;
    }
    let stdout = run(runner, kube, &pods_args(target, kube, &selector)).await?;
    let namespace_only = if target.kind == ObjectKind::Node {
        kube.namespace.as_str()
    } else {
        ""
    };
    pod_list(&String::from_utf8_lossy(&stdout), target, namespace_only).ok_or_else(malformed)
}

async fn load(
    runner: &Runner<'_>,
    kube: &KubeSettings,
    target: &ObjectRef,
    kind: ObjectDetailKind,
) -> std::result::Result<ObjectData, KubeState> {
    Ok(match kind {
        ObjectDetailKind::Overview => {
            let object = object_json(runner, kube, target).await?;
            match target.kind.workload() {
                Some(workload) => {
                    ObjectData::Workload(Box::new(workload_overview(&object, workload)))
                }
                None => ObjectData::Node(Box::new(node_overview(&object))),
            }
        }
        ObjectDetailKind::Pods => ObjectData::Pods(pods(runner, kube, target).await?),
        ObjectDetailKind::Events => {
            let args = events_args(
                &scope(read_scope(target, kube)),
                target.kind.api_kind(),
                &target.name,
            );
            let stdout = run(runner, kube, &args).await?;
            ObjectData::Events {
                items: events_of(&String::from_utf8_lossy(&stdout)).ok_or_else(malformed)?,
            }
        }
        ObjectDetailKind::Yaml => ObjectData::Yaml {
            text: String::from_utf8_lossy(&run(runner, kube, &object_args(target, "yaml")).await?)
                .into_owned(),
        },
    })
}

pub async fn read(
    runner: &Runner<'_>,
    kube: &KubeSettings,
    target: &ObjectRef,
    kind: ObjectDetailKind,
) -> ObjectDetail {
    match load(runner, kube, target, kind).await {
        Ok(data) => ObjectDetail {
            state: KubeState::Ready,
            data: Some(data),
        },
        Err(state) => ObjectDetail { state, data: None },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(kind: ObjectKind, namespace: &str, name: &str) -> ObjectRef {
        ObjectRef {
            kind,
            namespace: namespace.into(),
            name: name.into(),
        }
    }

    fn settings(namespace: &str) -> KubeSettings {
        KubeSettings {
            context: "c".into(),
            namespace: namespace.into(),
            kubectl: "/k".into(),
            kubeconfig: String::new(),
            operate: false,
        }
    }

    /// One `OBJECT_PODS` record, as kubectl prints it for a pod of `api`'s ReplicaSet.
    fn line(name: &str, owner: &str, hash: &str) -> String {
        format!(
            "web\t{name}\tn1\tRunning\t\t2026-11-08T10:00:00Z\t<no value>\t{owner},\t{hash}\t2\t\
             true;3|false;1|\t250m;64Mi|;|\n"
        )
    }

    #[test]
    fn a_deployment_lists_only_the_pods_of_its_own_replica_sets() {
        let api = target(ObjectKind::Deployment, "web", "api");
        let text = [
            line("api-7f9c-a", "ReplicaSet/api-7f9c", "7f9c"),
            line("api-v2-1b2c-a", "ReplicaSet/api-v2-1b2c", "1b2c"),
            line("api-loose", "ReplicaSet/api-old", "<no value>"),
        ]
        .concat();
        let list = pod_list(&text, &api, "").unwrap();
        assert_eq!(list.items.len(), 1);
        let row = &list.items[0];
        assert_eq!(row.name, "api-7f9c-a");
        assert_eq!((row.ready, row.total, row.restarts), (1, 2, 4));
        assert_eq!(row.cpu_request, Some(250));
        assert_eq!(row.memory_request, Some(64 * 1024 * 1024));
        assert!(!row.deleting);
    }

    #[test]
    fn other_workloads_match_their_owner_and_a_node_keeps_every_pod() {
        let text = [
            line("db-0", "StatefulSet/db", ""),
            line("db2-0", "StatefulSet/db2", ""),
            line("static", "Node/n1", ""),
        ]
        .concat();
        let db = target(ObjectKind::StatefulSet, "web", "db");
        assert_eq!(pod_list(&text, &db, "").unwrap().items.len(), 1);
        let node = target(ObjectKind::Node, "", "n1");
        let list = pod_list(&text, &node, "web").unwrap();
        assert_eq!(list.items.len(), 3);
        assert_eq!(list.namespace_only, "web");
        assert!(pod_list("too\tfew\n", &node, "").is_none());
    }

    #[test]
    fn the_reads_name_the_object_and_its_scope() {
        let api = target(ObjectKind::Deployment, "web", "api");
        assert_eq!(
            object_args(&api, "yaml"),
            "get deployment 'api' -n 'web' -o yaml"
        );
        let node = target(ObjectKind::Node, "", "n1");
        assert_eq!(object_args(&node, "json"), "get node 'n1' -o json");
        let selector = ["app=api".to_string(), "tier in (a,b)".to_string()];
        let args = pods_args(&api, &settings(""), &selector);
        assert!(
            args.starts_with("get pods -n 'web' -l 'app=api,tier in (a,b)' "),
            "{args}"
        );
        let args = pods_args(&node, &settings(""), &[]);
        assert!(
            args.starts_with("get pods -A --field-selector 'spec.nodeName=n1' "),
            "{args}"
        );
        assert!(pods_args(&node, &settings("web"), &[]).starts_with("get pods -n 'web' "));
        let events = events_args(&scope(""), "Node", "n1");
        assert!(
            events.starts_with(
                "get events -A --field-selector 'involvedObject.kind=Node,involvedObject.name=n1'"
            ),
            "{events}"
        );
    }

    #[test]
    fn the_answer_is_tagged_apart_from_the_objects_own_kind() {
        let value = serde_json::json!({ "kind": "Deployment", "metadata": { "name": "api" } });
        let data = ObjectData::Workload(Box::new(workload_overview(
            &value,
            WorkloadKind::Deployment,
        )));
        let json = serde_json::to_value(&data).unwrap();
        assert_eq!(json["kind"], "workload");
        assert_eq!(json["objectKind"], "Deployment");
        assert_eq!(json["replicas"]["misscheduled"], serde_json::Value::Null);
    }

    #[test]
    fn a_target_is_checked_before_anything_runs() {
        assert!(target(ObjectKind::Node, "", "n1").check().is_ok());
        assert!(target(ObjectKind::Node, "", "n1;reboot").check().is_err());
        assert!(target(ObjectKind::Job, "", "j").check().is_err());
        assert!(target(ObjectKind::Job, "web", "j").check().is_ok());
        assert!(target(ObjectKind::Job, "web", "J X").check().is_err());
        assert!(
            target(ObjectKind::Deployment, "Web", "api")
                .check()
                .is_err()
        );
    }
}

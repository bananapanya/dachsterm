use super::*;
use crate::{ssh::Connections, storage::Result};
use std::sync::Arc;
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ObservedPod {
    name: String,
    cpu_millis: Option<u64>,
    memory_bytes: Option<u64>,
    restarts: u64,
}
pub(crate) async fn observe_pods(
    connections: &Connections,
    id: &str,
    kube: &KubeSettings,
    slot: Arc<tokio::sync::Semaphore>,
) -> Result<Vec<ObservedPod>> {
    kube.validate()?;
    let _permit = slot
        .acquire_owned()
        .await
        .map_err(|_| Msg::NATIVE_KUBE_FAILED_TO_START_LOOKUP)?;
    let handle = connections.handle(id)?;
    let runner = Runner::Ssh(&handle);
    let counts = collect(&runner, kube, Kind::Pods).await;
    let Some(Data::Pods(pods)) = counts.data else {
        return Err(Msg::NATIVE_KUBE_FAILED_TO_START_LOOKUP.into());
    };
    let mut by_name = BTreeMap::new();
    for p in pods {
        let restarts = p
            .containers
            .iter()
            .chain(&p.init_containers)
            .map(|c| u64::from(c.restarts))
            .sum();
        by_name.insert(
            p.name.clone(),
            ObservedPod {
                name: p.name,
                restarts,
                ..Default::default()
            },
        );
    }
    let usages = collect(&runner, kube, Kind::PodUsage).await;
    if let Some(Data::PodUsage(items)) = usages.data {
        for usage in items {
            if let Some(p) = by_name.get_mut(&usage.name) {
                p.cpu_millis = Some(usage.cpu);
                p.memory_bytes = Some(usage.memory);
            }
        }
    }
    Ok(by_name.into_values().collect())
}

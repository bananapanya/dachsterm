import { tr } from '../../lib/i18n';
import { nodeNameOfGroup, workloadOfGroup } from './actionModel';
import type {
  Condition,
  Measure,
  ObjectKind,
  ObjectRef,
  PodRow,
  WorkloadOverview,
} from './objectTypes';
import type { TreeRow } from './tree';
import { formatCpu, formatMemory } from './treeFormat';
import type { Health } from './treePods';

export type ObjectPanelTab = 'overview' | 'pods' | 'events' | 'yaml';
export type ObjectPanelTarget = ObjectRef & { tab: ObjectPanelTab };

export const objectPanelTabs: { id: ObjectPanelTab; label: string }[] = [
  {
    id: 'overview',
    get label() {
      return tr('kube.podPanel.overview');
    },
  },
  {
    id: 'pods',
    get label() {
      return tr('kube.objectPanel.pods');
    },
  },
  {
    id: 'events',
    get label() {
      return tr('kube.podPanel.event');
    },
  },
  { id: 'yaml', label: 'YAML' },
];

/** The owner kinds the tree groups by that have a panel. A static pod's owner is its node. */
const workloadKinds: Record<string, ObjectKind> = {
  Deployment: 'deployment',
  StatefulSet: 'statefulSet',
  DaemonSet: 'daemonSet',
  ReplicaSet: 'replicaSet',
  Job: 'job',
  Node: 'node',
};

const nodeRef = (name: string): ObjectRef => ({ kind: 'node', namespace: '', name });

/** What a row other than a pod stands for: a workload group, a node, or a node group. */
export function objectOfRow(row: TreeRow): ObjectRef | null {
  if (row.type === 'node') return nodeRef(row.view.node.name);
  if (row.type !== 'group') return null;
  const node = nodeNameOfGroup(row.group.id);
  if (node) return nodeRef(node);
  const workload = workloadOfGroup(row.group.id);
  const kind = workload && workloadKinds[workload.kind];
  if (!workload || !kind) return null;
  return kind === 'node' ? nodeRef(workload.name) : { ...workload, kind };
}

/** The heading's kind, as kubectl spells it. */
export const kindLabel: Record<ObjectKind, string> = {
  deployment: 'Deployment',
  statefulSet: 'StatefulSet',
  daemonSet: 'DaemonSet',
  replicaSet: 'ReplicaSet',
  job: 'Job',
  node: 'Node',
};

export const sameObject = (a: ObjectRef, b: ObjectRef) =>
  a.kind === b.kind && a.namespace === b.namespace && a.name === b.name;

const conditionTrue = (overview: { conditions: Condition[] }, type: string) =>
  overview.conditions.find((item) => item.conditionType === type && item.status === 'True');

const NODE_PRESSURE = ['MemoryPressure', 'DiskPressure', 'PIDPressure', 'NetworkUnavailable'];

/** Which conditions are bad news. Unknown condition types are only shown, never judged. */
export function conditionHealth(condition: Condition): Health {
  const { conditionType: type, status, reason } = condition;
  if (type === 'Ready') return status === 'True' ? 'ok' : 'error';
  if (NODE_PRESSURE.includes(type)) return status === 'True' ? 'warn' : 'ok';
  if (type === 'ReplicaFailure' || type === 'Failed') return status === 'True' ? 'error' : 'ok';
  if (reason === 'ProgressDeadlineExceeded') return 'error';
  if (type === 'Available' || type === 'Progressing') return status === 'True' ? 'ok' : 'warn';
  return 'ok';
}

export type RolloutState = { text: string; health: Health };

const counted = (value: number | null) => value ?? 0;

function jobState(overview: WorkloadOverview): RolloutState {
  const job = overview.job!;
  const failed = conditionTrue(overview, 'Failed');
  if (failed)
    return { text: tr('kube.objectPanel.jobFailed', { reason: failed.reason }), health: 'error' };
  if (conditionTrue(overview, 'Complete'))
    return { text: tr('kube.objectPanel.jobComplete'), health: 'ok' };
  if (job.suspended) return { text: tr('kube.objectPanel.suspended'), health: 'warn' };
  return { text: tr('kube.objectPanel.jobRunning', { active: job.active }), health: 'ok' };
}

/**
 * What `kubectl rollout status` would say, from the same fields: the controller must have seen the
 * newest spec, every replica must run it, and the old ones must be gone.
 */
export function rolloutState(overview: WorkloadOverview): RolloutState {
  const { replicas, rollout } = overview;
  if (overview.deleting) return { text: tr('kube.objectPanel.deleting'), health: 'warn' };
  if (overview.job) return jobState(overview);
  if (
    rollout.generation !== null &&
    rollout.observedGeneration !== null &&
    rollout.observedGeneration < rollout.generation
  )
    return { text: tr('kube.objectPanel.waitingForController'), health: 'warn' };
  const progressing = overview.conditions.find((item) => item.conditionType === 'Progressing');
  if (progressing?.reason === 'ProgressDeadlineExceeded')
    return { text: tr('kube.objectPanel.stalled'), health: 'error' };
  if (rollout.paused) return { text: tr('kube.objectPanel.paused'), health: 'warn' };
  const desired = counted(replicas.desired);
  // `OnDelete` replaces nothing by itself, and a partition keeps the replicas below it as they are.
  const rolling = rollout.strategy !== 'OnDelete';
  const wanted = Math.max(0, desired - counted(rollout.partition));
  const updated = counted(replicas.updated);
  const updating = {
    text: tr('kube.objectPanel.updating', { updated, wanted }),
    health: 'warn',
  } as const;
  if (rolling && replicas.updated !== null && updated < wanted) return updating;
  const revisions = rollout.updateRevision && rollout.currentRevision !== rollout.updateRevision;
  if (rolling && revisions && rollout.partition === null) return updating;
  // Only a Deployment keeps old ReplicaSets' pods running beside the new ones while it rolls.
  if (overview.objectKind === 'Deployment' && counted(replicas.current) > updated)
    return { text: tr('kube.objectPanel.oldReplicasLeaving'), health: 'warn' };
  const available = replicas.available ?? replicas.ready;
  if (counted(available) < desired)
    return {
      text: tr('kube.objectPanel.notAllReady', { ready: counted(available), desired }),
      health: 'warn',
    };
  return { text: tr('kube.objectPanel.complete'), health: 'ok' };
}

export function podRowHealth(row: PodRow): Health {
  if (row.phase === 'Succeeded') return 'ok';
  if (row.phase === 'Failed' || row.phase === 'Unknown') return 'error';
  if (row.deleting || row.phase === 'Pending' || row.ready < row.total) return 'warn';
  return 'ok';
}

export const podRowStatus = (row: PodRow) =>
  row.deleting ? tr('kube.objectPanel.deleting') : row.reason || row.phase;

/** What the scheduler counts against a node: requests of pods that have not finished. */
export function requestTotals(pods: PodRow[]) {
  const running = pods.filter((row) => row.phase !== 'Succeeded' && row.phase !== 'Failed');
  const total = (pick: (row: PodRow) => number | null) => {
    const values = running.map(pick).filter((value): value is number => value !== null);
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };
  return { cpu: total((row) => row.cpuRequest), memory: total((row) => row.memoryRequest) };
}

export function amountText(measure: Measure, value: number | null) {
  if (value === null) return tr('common.none');
  if (measure === 'cpu') return formatCpu(value);
  if (measure === 'bytes') return formatMemory(value);
  return String(value);
}

/** `요청 1.2 / 할당 가능 4 (30%)`; the share is left out when either side is unknown. */
export function requestedOf(
  measure: Measure,
  requested: number | null,
  allocatable: number | null,
) {
  const share =
    requested !== null && allocatable
      ? tr('kube.objectPanel.share', { percent: Math.round((requested / allocatable) * 100) })
      : '';
  return tr('kube.objectPanel.requestedOfAllocatable', {
    requested: amountText(measure, requested),
    allocatable: amountText(measure, allocatable),
    share,
  });
}

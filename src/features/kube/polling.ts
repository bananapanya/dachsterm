import { tr } from '../../lib/i18n';
import type { KubeState } from './kubeModel';
import type { Snapshot, SnapshotItems, SnapshotKind } from './snapshotTypes';

/** Design KV.2. The periods are the shortest wait; a slow cluster stretches them. */
export const pollPeriods: Record<SnapshotKind, number> = {
  pods: 5_000,
  workloads: 15_000,
  services: 30_000,
  nodes: 15_000,
  podUsage: 15_000,
  nodeUsage: 15_000,
  events: 15_000,
  pvcs: 30_000,
  jobs: 30_000,
  hpas: 30_000,
};
export const snapshotKinds = Object.keys(pollPeriods) as SnapshotKind[];

/** What decides problems, and all that a hidden tab polls while its alerts are on (KV.7). */
export const problemKinds: readonly SnapshotKind[] = [
  'pods',
  'workloads',
  'nodes',
  'pvcs',
  'jobs',
  'hpas',
];

/** The kinds the tree and dashboard show. A refused PVC list is not their problem to report. */
export const overviewKinds = snapshotKinds.filter(
  (kind) => !['pvcs', 'jobs', 'hpas'].includes(kind),
);

const SLOW_FACTOR = 3;
const LIMIT_FACTOR = 4;
const MAX_BACKOFF = 120_000;

type KindSchedule = { inFlight: boolean; nextAt: number };
export type Schedule = Record<SnapshotKind, KindSchedule>;

const eachKind = (make: (kind: SnapshotKind) => KindSchedule) =>
  Object.fromEntries(snapshotKinds.map((kind) => [kind, make(kind)])) as Schedule;

export const newSchedule = (now: number): Schedule =>
  eachKind(() => ({ inFlight: false, nextAt: now }));

/** A tab shown again refreshes at once, except what is still running: one request per kind. */
export const resumed = (schedule: Schedule, now: number): Schedule =>
  eachKind((kind) => (schedule[kind].inFlight ? schedule[kind] : { inFlight: false, nextAt: now }));

export const dueKinds = (
  schedule: Schedule,
  now: number,
  kinds: readonly SnapshotKind[] = snapshotKinds,
) => kinds.filter((kind) => !schedule[kind].inFlight && schedule[kind].nextAt <= now);

export const started = (schedule: Schedule, kind: SnapshotKind): Schedule => ({
  ...schedule,
  [kind]: { ...schedule[kind], inFlight: true },
});

/**
 * The wait starts after the previous run ended. A refused channel is only a busy connection, so it
 * tries again on the normal period. A limit means this scope is too big to poll at this rate.
 */
export function backoffDelay(base: number, elapsedMs: number, state: KubeState) {
  const period = Math.max(base, elapsedMs * SLOW_FACTOR);
  if (state.kind === 'timedOut' || state.kind === 'tooLarge')
    return Math.min(MAX_BACKOFF, Math.max(period, base * LIMIT_FACTOR));
  return period;
}

export const delayAfter = (kind: SnapshotKind, elapsedMs: number, state: KubeState) =>
  backoffDelay(pollPeriods[kind], elapsedMs, state);

export const finished = (
  schedule: Schedule,
  kind: SnapshotKind,
  now: number,
  snapshot: Pick<Snapshot, 'elapsedMs' | 'state'>,
): Schedule => ({
  ...schedule,
  [kind]: { inFlight: false, nextAt: now + delayAfter(kind, snapshot.elapsedMs, snapshot.state) },
});

/** Milliseconds until the next kind is due; `null` while every kind is running. */
export function nextWakeIn(
  schedule: Schedule,
  now: number,
  kinds: readonly SnapshotKind[] = snapshotKinds,
) {
  const waiting = kinds.filter((kind) => !schedule[kind].inFlight);
  if (!waiting.length) return null;
  return Math.max(0, Math.min(...waiting.map((kind) => schedule[kind].nextAt)) - now);
}

type Entry<K extends SnapshotKind> = {
  data: SnapshotItems[K] | null;
  /** When `data` was collected. It does not move when a later poll fails. */
  collectedAt: number | null;
  state: KubeState | null;
};
export type SnapshotStore = { [K in SnapshotKind]: Entry<K> };

export const emptySnapshots = () =>
  Object.fromEntries(
    snapshotKinds.map((kind) => [kind, { data: null, collectedAt: null, state: null }]),
  ) as SnapshotStore;

/** What a poll that failed in the app, not in kubectl, looks like to the rest of the code. */
export const failedSnapshot = (message: string): Snapshot => ({
  state: { kind: 'unknown', message },
  data: null,
  collectedAt: Date.now(),
  elapsedMs: 0,
});

/**
 * A failed poll keeps the last data, so a brief outage does not blank the screen. Two states mean
 * the data will not come at all, and only that kind is emptied: no permission, no metrics-server.
 */
export function applySnapshot(
  store: SnapshotStore,
  kind: SnapshotKind,
  snapshot: Snapshot,
): SnapshotStore {
  const { state, data, collectedAt } = snapshot;
  const entry =
    state.kind === 'ready' && data
      ? { data: data.items, collectedAt, state }
      : state.kind === 'forbidden' || state.kind === 'metricsMissing'
        ? { data: null, collectedAt: null, state }
        : { ...store[kind], state };
  return { ...store, [kind]: entry } as SnapshotStore;
}

export function stateNote(state: KubeState): string {
  switch (state.kind) {
    case 'ready':
      return '';
    case 'unreachable':
      return tr('kube.polling.cannotConnectToCluster');
    case 'authPluginFailed':
      return tr('kube.polling.authenticationPluginExecutionFailed');
    case 'authFailed':
      return tr('kube.polling.clusterAuthenticationFailed');
    case 'forbidden':
      return tr('kube.polling.permissionDenied');
    case 'contextMissing':
      return tr('kube.polling.contextNotFound');
    case 'kubectlMissing':
      return tr('kube.polling.kubectlNotFound');
    case 'configMissing':
      return tr('kube.polling.kubernetesConfigFileMissing');
    case 'configUnreadable':
      return tr('kube.polling.unableToReadKubernetesConfig');
    case 'channelLimit':
      return tr('kube.polling.hitServerSessionLimit');
    case 'notFound':
      return tr('kube.polling.podNotFound');
    case 'metricsMissing':
      return tr('kube.polling.metricsServerNotFound');
    case 'timedOut':
      return tr('kube.polling.queryTimeoutNarrowNamespace');
    case 'tooLarge':
      return tr('kube.polling.queryResultTooLargeNarrow');
    case 'unknown':
      return state.message;
  }
}

export const ageAgo = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return tr('kube.polling.ago', { seconds });
  if (seconds < 3600) return tr('kube.polling.minutesAgo', { value1: Math.floor(seconds / 60) });
  return tr('kube.polling.hoursAgo', { value1: Math.floor(seconds / 3600) });
};

/** The header's reading of the pod list, which is what the tree shows and refreshes fastest. */
export function freshness(store: SnapshotStore, now: number) {
  const { collectedAt, state } = store.pods;
  return {
    age: collectedAt === null ? null : ageAgo(now - collectedAt),
    warning: state && state.kind !== 'ready' ? stateNote(state) : null,
  };
}

const kindNames: Record<SnapshotKind, string> = {
  get pods() {
    return tr('kube.polling.pod');
  },
  get workloads() {
    return tr('kube.polling.workload');
  },
  get services() {
    return tr('kube.polling.service');
  },
  get nodes() {
    return tr('kube.polling.node');
  },
  get podUsage() {
    return tr('kube.polling.podUsage');
  },
  get nodeUsage() {
    return tr('kube.polling.nodeUsage');
  },
  get events() {
    return tr('kube.polling.warningEvent');
  },
  pvcs: 'PVC',
  jobs: 'Job',
  hpas: 'HPA',
};

/** One line for each kind that did not arrive, so an empty column has a reason next to it. */
export function kindNotes(store: SnapshotStore) {
  return overviewKinds.flatMap((kind) => {
    const state = store[kind].state;
    return kind !== 'pods' && state && state.kind !== 'ready'
      ? [`${kindNames[kind]}: ${stateNote(state)}`]
      : [];
  });
}

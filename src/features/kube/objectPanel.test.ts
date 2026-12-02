import { describe, expect, it } from 'vitest';
import {
  amountText,
  conditionHealth,
  objectOfRow,
  podRowHealth,
  requestTotals,
  requestedOf,
  rolloutState,
} from './objectPanel';
import type { Condition, PodRow, WorkloadOverview } from './objectTypes';
import { nodeGroupId, nodeRowId, workloadGroupId, type TreeRow } from './tree';

const group = (id: string) => ({ type: 'group', id, group: { id } }) as unknown as TreeRow;
const nodeRow = (name: string) =>
  ({ type: 'node', id: nodeRowId(name), view: { node: { name } } }) as unknown as TreeRow;

const condition = (conditionType: string, status: string, reason = ''): Condition => ({
  conditionType,
  status,
  reason,
  message: '',
  changed: '',
});

const deployment = (patch: Partial<WorkloadOverview> = {}): WorkloadOverview => ({
  objectKind: 'Deployment',
  namespace: 'web',
  name: 'api',
  uid: 'd1',
  created: '',
  deleting: false,
  ownerKind: '',
  ownerName: '',
  replicas: {
    desired: 3,
    current: 3,
    ready: 3,
    updated: 3,
    available: 3,
    unavailable: 0,
    misscheduled: null,
  },
  rollout: {
    strategy: 'RollingUpdate',
    maxSurge: '25%',
    maxUnavailable: '25%',
    partition: null,
    paused: false,
    revision: '2',
    currentRevision: '',
    updateRevision: '',
    generation: 2,
    observedGeneration: 2,
  },
  job: null,
  selector: ['app=api'],
  conditions: [condition('Available', 'True'), condition('Progressing', 'True')],
  containers: [],
  ...patch,
});

const podRow = (patch: Partial<PodRow> = {}): PodRow => ({
  namespace: 'web',
  name: 'api-1',
  node: 'n1',
  phase: 'Running',
  reason: '',
  created: '',
  deleting: false,
  ready: 1,
  total: 1,
  restarts: 0,
  cpuRequest: 100,
  memoryRequest: 1024,
  ...patch,
});

describe('which object a row stands for', () => {
  it('reads workload groups, including a static pod owned by its node', () => {
    expect(objectOfRow(group(workloadGroupId('web', 'Deployment', 'api')))).toEqual({
      kind: 'deployment',
      namespace: 'web',
      name: 'api',
    });
    expect(objectOfRow(group(workloadGroupId('web', 'Job', 'nightly-1')))?.kind).toBe('job');
    expect(objectOfRow(group(workloadGroupId('kube-system', 'Node', 'n1')))).toEqual({
      kind: 'node',
      namespace: '',
      name: 'n1',
    });
  });

  it('reads node rows and node groups', () => {
    expect(objectOfRow(nodeRow('n1'))).toEqual({ kind: 'node', namespace: '', name: 'n1' });
    expect(objectOfRow(group(nodeGroupId('n2')))?.name).toBe('n2');
  });

  it('has nothing for owners it cannot read, services, namespaces or pods', () => {
    expect(objectOfRow(group(workloadGroupId('web', 'Rollout', 'x')))).toBeNull();
    expect(objectOfRow(group('ns:web/svc:api'))).toBeNull();
    expect(objectOfRow(group('ns:web'))).toBeNull();
    expect(objectOfRow(group(`${nodeGroupId('n1')}/ns:web`))).toBeNull();
    expect(objectOfRow({ type: 'pod' } as unknown as TreeRow)).toBeNull();
    expect(objectOfRow({ type: 'nodes' } as unknown as TreeRow)).toBeNull();
  });
});

describe('rollout state', () => {
  it('is complete when every replica runs the newest spec', () => {
    expect(rolloutState(deployment())).toMatchObject({ text: '롤아웃 완료', health: 'ok' });
  });

  it('waits for the controller before it reads the counts', () => {
    const rollout = { ...deployment().rollout, observedGeneration: 1 };
    expect(rolloutState(deployment({ rollout })).health).toBe('warn');
    expect(rolloutState(deployment({ rollout })).text).toContain('컨트롤러');
  });

  it('says how far an update has come and when old replicas are still leaving', () => {
    const replicas = deployment().replicas;
    expect(rolloutState(deployment({ replicas: { ...replicas, updated: 1 } })).text).toBe(
      '업데이트 중 1/3',
    );
    expect(rolloutState(deployment({ replicas: { ...replicas, current: 4 } })).text).toContain(
      '이전 레플리카',
    );
    expect(rolloutState(deployment({ replicas: { ...replicas, available: 2 } })).text).toBe(
      '사용 가능 2/3',
    );
  });

  it('marks a stalled deployment as an error', () => {
    const conditions = [condition('Progressing', 'False', 'ProgressDeadlineExceeded')];
    expect(rolloutState(deployment({ conditions }))).toMatchObject({ health: 'error' });
  });

  it('respects a partition and an OnDelete strategy', () => {
    const base = deployment({ objectKind: 'StatefulSet' });
    const partitioned = deployment({
      objectKind: 'StatefulSet',
      replicas: { ...base.replicas, updated: 1 },
      rollout: { ...base.rollout, partition: 2, currentRevision: 'a', updateRevision: 'b' },
    });
    expect(rolloutState(partitioned).health).toBe('ok');
    const onDelete = deployment({
      objectKind: 'DaemonSet',
      replicas: { ...base.replicas, updated: 0 },
      rollout: { ...base.rollout, strategy: 'OnDelete' },
    });
    expect(rolloutState(onDelete).health).toBe('ok');
  });

  it('reads a job from its conditions', () => {
    const job = {
      completions: 1,
      parallelism: 1,
      active: 1,
      succeeded: 0,
      failed: 0,
      backoffLimit: 6,
      suspended: false,
      started: '',
      finished: '',
    };
    expect(rolloutState(deployment({ objectKind: 'Job', job })).text).toBe('실행 중 1개');
    const failed = deployment({
      objectKind: 'Job',
      job,
      conditions: [condition('Failed', 'True', 'BackoffLimitExceeded')],
    });
    expect(rolloutState(failed)).toEqual({
      text: '실패: BackoffLimitExceeded',
      health: 'error',
    });
  });
});

describe('conditions and pods', () => {
  it('judges node and workload conditions by what they mean', () => {
    expect(conditionHealth(condition('Ready', 'Unknown'))).toBe('error');
    expect(conditionHealth(condition('MemoryPressure', 'True'))).toBe('warn');
    expect(conditionHealth(condition('MemoryPressure', 'False'))).toBe('ok');
    expect(conditionHealth(condition('Available', 'False'))).toBe('warn');
    expect(conditionHealth(condition('ReplicaFailure', 'True'))).toBe('error');
    expect(conditionHealth(condition('SomethingNew', 'False'))).toBe('ok');
  });

  it('marks pods that are not running fine', () => {
    expect(podRowHealth(podRow())).toBe('ok');
    expect(podRowHealth(podRow({ phase: 'Succeeded', ready: 0 }))).toBe('ok');
    expect(podRowHealth(podRow({ ready: 0 }))).toBe('warn');
    expect(podRowHealth(podRow({ phase: 'Failed' }))).toBe('error');
  });

  it('adds up what unfinished pods request against what the node can give', () => {
    const totals = requestTotals([
      podRow(),
      podRow({ cpuRequest: 400, memoryRequest: null }),
      podRow({ phase: 'Succeeded', cpuRequest: 9000 }),
    ]);
    expect(totals).toEqual({ cpu: 500, memory: 1024 });
    expect(requestTotals([podRow({ cpuRequest: null })]).cpu).toBeNull();
    expect(requestedOf('cpu', 500, 2000)).toContain('(25%)');
    expect(requestedOf('cpu', 500, null)).not.toContain('%');
    expect(amountText('count', 110)).toBe('110');
    expect(amountText('bytes', null)).toBe('없음');
  });
});

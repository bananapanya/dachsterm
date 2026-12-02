import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/kube-workspace';
import { NOW, detection, ok, pod, saved } from './fixtures/kube-data';
import type { ObjectDetail, PodRow } from '../../src/features/kube/objectTypes';

// KV.4: a workload's and a node's panel opens the way a pod's does.
const snapshots = {
  pods: ok({ kind: 'pods', items: [pod('api-1'), pod('api-2')] }),
  workloads: ok({
    kind: 'workloads',
    items: [{ kind: 'Deployment', namespace: 'web', name: 'api', desired: 2, ready: 1 }],
  }),
  services: ok({ kind: 'services', items: [] }),
  nodes: ok({
    kind: 'nodes',
    items: [
      {
        name: 'n1',
        ready: true,
        unschedulable: true,
        cpuAllocatable: 4000,
        memoryAllocatable: 8 * 2 ** 30,
      },
    ],
  }),
  podUsage: ok({ kind: 'podUsage', items: [] }),
  nodeUsage: ok({ kind: 'nodeUsage', items: [] }),
  events: ok({ kind: 'events', items: [] }),
};

const ready = { kind: 'ready' as const };
const condition = (conditionType: string, status: string, reason = '', message = '') => ({
  conditionType,
  status,
  reason,
  message,
  changed: '2026-11-08T10:00:00Z',
});
const podRow = (name: string, patch: Partial<PodRow> = {}): PodRow => ({
  namespace: 'web',
  name,
  node: 'n1',
  phase: 'Running',
  reason: '',
  created: '2026-11-08T11:00:00Z',
  deleting: false,
  ready: 1,
  total: 1,
  restarts: 0,
  cpuRequest: 500,
  memoryRequest: 2 ** 30,
  ...patch,
});

const workload: Record<string, ObjectDetail> = {
  overview: {
    state: ready,
    data: {
      kind: 'workload',
      objectKind: 'Deployment',
      namespace: 'web',
      name: 'api',
      uid: 'd1',
      created: '2026-11-08T10:00:00Z',
      deleting: false,
      ownerKind: '',
      ownerName: '',
      replicas: {
        desired: 2,
        current: 2,
        ready: 1,
        updated: 1,
        available: 1,
        unavailable: 1,
        misscheduled: null,
      },
      rollout: {
        strategy: 'RollingUpdate',
        maxSurge: '25%',
        maxUnavailable: '0',
        partition: null,
        paused: false,
        revision: '3',
        currentRevision: '',
        updateRevision: '',
        generation: 3,
        observedGeneration: 3,
      },
      job: null,
      selector: ['app=api'],
      conditions: [
        condition('Available', 'False', 'MinimumReplicasUnavailable'),
        condition(
          'Progressing',
          'True',
          'ReplicaSetUpdated',
          'ReplicaSet "api-7f9c" is progressing.',
        ),
      ],
      containers: [
        {
          name: 'app',
          image: 'registry.test/api:3',
          init: false,
          cpuRequest: 100,
          memoryRequest: 2 ** 20,
          cpuLimit: 200,
          memoryLimit: null,
        },
      ],
    },
  },
  pods: {
    state: ready,
    data: {
      kind: 'pods',
      namespaceOnly: '',
      truncated: false,
      items: [podRow('api-1'), podRow('api-2', { phase: 'Pending', ready: 0 })],
    },
  },
  events: {
    state: ready,
    data: {
      kind: 'events',
      items: [
        {
          eventType: 'Normal',
          reason: 'ScalingReplicaSet',
          count: 1,
          time: '2026-11-08T11:30:00Z',
          message: 'Scaled up replica set api-7f9c to 1',
        },
      ],
    },
  },
};

const node: Record<string, ObjectDetail> = {
  overview: {
    state: ready,
    data: {
      kind: 'node',
      name: 'n1',
      uid: 'n-1',
      created: '2026-11-01T00:00:00Z',
      deleting: false,
      unschedulable: true,
      roles: ['worker'],
      addresses: [{ addressType: 'InternalIP', address: '172.18.0.2' }],
      conditions: [
        condition('MemoryPressure', 'True', 'KubeletHasInsufficientMemory'),
        condition('Ready', 'True', 'KubeletReady'),
      ],
      taints: [{ key: 'node.kubernetes.io/unschedulable', value: '', effect: 'NoSchedule' }],
      resources: [
        { name: 'cpu', measure: 'cpu', capacity: 4000, allocatable: 4000 },
        { name: 'nvidia.com/gpu', measure: 'count', capacity: 2, allocatable: 2 },
      ],
      info: {
        kubelet: 'v1.33.1',
        osImage: 'Debian GNU/Linux 12',
        kernel: '6.6.0',
        runtime: 'containerd://2.0',
        architecture: 'amd64',
      },
    },
  },
  pods: {
    state: ready,
    data: {
      kind: 'pods',
      namespaceOnly: '',
      truncated: false,
      items: [podRow('api-1'), podRow('coredns-1', { namespace: 'kube-system' })],
    },
  },
};

async function open(page: Page) {
  await page.clock.install({ time: NOW });
  await page.addInitScript(
    ({ detection, snapshots }) => {
      window.__kube = {
        detections: [detection],
        persist: true,
        snapshots,
        copyResult: { typed: 'wait' },
        calls: [],
        copied: [],
        terminals: [],
      };
    },
    { detection: { ...detection, saved }, snapshots },
  );
  await page.goto('/tests/ui/fixtures/kube-workspace.html');
  await expect(page.getByRole('tree', { name: '클러스터 트리' })).toBeVisible();
}

const answer = (page: Page, answers: Record<string, ObjectDetail>) =>
  page.evaluate((answers) => {
    window.__kube.objectAnswers = answers;
  }, answers);
const row = (page: Page, name: string) =>
  page
    .getByRole('treeitem')
    .filter({ has: page.getByText(name, { exact: true }) })
    .first();
const panel = (page: Page) => page.locator('.kube-panel');
const objectCalls = (page: Page) =>
  page.evaluate(() =>
    window.__kube.calls.filter((call) => call.command === 'kube_object_detail').map((c) => c.args),
  );

test('a workload row opens its panel from the menu, and its pods open their own', async ({
  page,
}) => {
  await open(page);
  await answer(page, workload);
  await row(page, 'Deployment/api').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /상세/ }).click();
  await expect(panel(page).getByRole('tablist', { name: '워크로드 상세' })).toBeVisible();
  await expect(panel(page)).toContainText('Deployment');
  await expect(panel(page)).toContainText('업데이트 중 1/2');
  await expect(panel(page)).toContainText('RollingUpdate · maxSurge 25% · maxUnavailable 0');
  await expect(panel(page)).toContainText('app=api');
  await expect(panel(page)).toContainText('registry.test/api:3');
  await expect(panel(page).locator('tr.warn')).toContainText('MinimumReplicasUnavailable');
  expect((await objectCalls(page))[0]).toMatchObject({
    target: { kind: 'deployment', namespace: 'web', name: 'api' },
    kind: 'overview',
  });

  await panel(page).getByRole('tab', { name: '파드' }).click();
  await expect(panel(page).locator('tbody tr')).toHaveCount(2);
  await expect(panel(page).locator('tbody tr').nth(1)).toContainText('0/1');
  await panel(page).getByRole('button', { name: 'api-2', exact: true }).click();
  await expect(panel(page).getByRole('tablist', { name: '파드 상세' })).toBeVisible();
  await expect(panel(page).getByRole('tab', { name: '장애 원인' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByRole('tree', { name: '클러스터 트리' })).toBeFocused();
});

test('E on a workload row opens its events, and a double click its overview', async ({ page }) => {
  await open(page);
  await answer(page, workload);
  await row(page, 'Deployment/api').click();
  await page.keyboard.press('e');
  await expect(panel(page).getByRole('tab', { name: '이벤트' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(panel(page)).toContainText('Scaled up replica set api-7f9c to 1');
  await page.keyboard.press('Escape');
  await row(page, 'Deployment/api').dblclick();
  await expect(panel(page)).toContainText('업데이트 중 1/2');
  // A double click opened the panel without folding the group.
  await expect(row(page, 'api-1')).toBeVisible();
});

test('a node row shows cordon, taints, resources and what its pods request', async ({ page }) => {
  await open(page);
  await answer(page, node);
  await page.getByRole('treeitem').first().locator('.kube-tree-fold').click();
  await row(page, 'n1').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /상세/ }).click();
  await expect(panel(page).getByRole('tablist', { name: '노드 상세' })).toBeVisible();
  await expect(panel(page)).toContainText('중지됨 (cordon)');
  await expect(panel(page)).toContainText('node.kubernetes.io/unschedulable:NoSchedule');
  await expect(panel(page)).toContainText('nvidia.com/gpu');
  await expect(panel(page).locator('tr.warn')).toContainText('MemoryPressure');
  await panel(page).getByRole('tab', { name: '파드' }).click();
  await expect(panel(page)).toContainText('kube-system');
  await expect(panel(page)).toContainText('(25%)');
  expect((await objectCalls(page)).at(-1)).toMatchObject({
    target: { kind: 'node', namespace: '', name: 'n1' },
    kind: 'pods',
  });
});

test('an object that is gone says so in its own words', async ({ page }) => {
  await open(page);
  await answer(page, { overview: { state: { kind: 'notFound' }, data: null } });
  await row(page, 'Deployment/api').dblclick();
  await expect(panel(page)).toContainText('Deployment/api을(를) 찾을 수 없습니다');
});

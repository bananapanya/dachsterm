import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/kube-workspace';
import { NOW, detection, ok, pod, saved } from './fixtures/kube-data';
import type {
  ForwardStarted,
  PortForward,
  PortsRead,
} from '../../src/features/kube/portForwardModel';

const snapshots = {
  pods: ok({ kind: 'pods', items: [pod('api-1')] }),
  workloads: ok({
    kind: 'workloads',
    items: [{ kind: 'Deployment', namespace: 'web', name: 'api', desired: 1, ready: 1 }],
  }),
  services: ok({
    kind: 'services',
    items: [
      {
        namespace: 'web',
        name: 'api-svc',
        serviceType: 'ClusterIP',
        address: {
          host: 'fd00::55',
          ports: [
            { port: 8080, tls: false },
            { port: 8443, tls: true },
          ],
        },
        selector: { app: 'api' },
        readyEndpoints: 1,
        notReadyEndpoints: 0,
      },
    ],
  }),
  nodes: ok({ kind: 'nodes', items: [] }),
  podUsage: ok({ kind: 'podUsage', items: [] }),
  nodeUsage: ok({ kind: 'nodeUsage', items: [] }),
  events: ok({ kind: 'events', items: [] }),
};

const opened: PortForward = {
  id: 'f1',
  connectionId: 'connection',
  target: { namespace: 'web', kind: 'pod', name: 'api-1' },
  port: 8080,
  localPort: 18080,
  onServer: true,
};

async function open(page: Page, forward: { ports?: PortsRead; started?: ForwardStarted }) {
  await page.clock.install({ time: NOW });
  await page.addInitScript(
    ({ detection, snapshots, forward }) => {
      window.__kube = {
        detections: [detection],
        persist: true,
        snapshots,
        forward,
        copyResult: { typed: 'wait' },
        calls: [],
        copied: [],
        terminals: [],
      };
    },
    { detection: { ...detection, saved }, snapshots, forward },
  );
  await page.goto('/tests/ui/fixtures/kube-workspace.html?handoff');
  await expect(page.getByRole('tree', { name: '클러스터 트리' })).toBeVisible();
}

const calls = (page: Page, command: string) =>
  page.evaluate(
    (command) => window.__kube.calls.filter((c) => c.command === command).map((c) => c.args),
    command,
  );

async function openFromPod(page: Page) {
  await page
    .getByRole('treeitem')
    .filter({ has: page.getByText('api-1', { exact: true }) })
    .first()
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: /포트 포워딩/ }).click();
  return page.getByRole('dialog', { name: 'pod/api-1 포트 포워딩' });
}

const header = (page: Page) => page.getByRole('tablist', { name: '쿠버네티스 화면' });

test('a pod port opens only after the user picks one, and the header lists it', async ({
  page,
}) => {
  await open(page, {
    ports: {
      kind: 'ready',
      ports: [
        { port: 8080, name: 'web', note: 'app' },
        { port: 9100, name: '', note: 'metrics' },
      ],
    },
    started: { kind: 'open', forward: opened },
  });
  await expect(header(page).getByRole('button', { name: /포트 포워딩 \d/ })).toHaveCount(0);
  const dialog = await openFromPod(page);
  await expect(dialog).toContainText('다른 계정도 접속할 수 있습니다');
  const openButton = dialog.getByRole('button', { name: '포워딩 시작', exact: true });
  await expect(openButton).toBeDisabled();
  await dialog.getByRole('radio', { name: /8080/ }).check();
  await openButton.click();

  await expect(dialog).toContainText('127.0.0.1:18080');
  expect(await calls(page, 'kube_port_forward_start')).toEqual([
    {
      id: 'connection',
      kube: saved,
      target: { namespace: 'web', kind: 'pod', name: 'api-1' },
      port: 8080,
    },
  ]);
  expect(await calls(page, 'kube_port_forward_ports')).toEqual([
    { id: 'connection', kube: saved, target: { namespace: 'web', kind: 'pod', name: 'api-1' } },
  ]);
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();

  await header(page).getByRole('button', { name: '포트 포워딩 1' }).click();
  const list = page.getByRole('dialog', { name: '포트 포워딩' });
  await expect(list).toContainText('web/pod/api-1:8080');
  await list.getByRole('button', { name: 'pod/api-1:8080 닫기' }).click();
  expect(await calls(page, 'kube_port_forward_stop')).toEqual([
    { request: { scope: 'one', id: 'f1' } },
  ]);
  await expect(list.getByText('포워딩 중인 포트가 없습니다.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(header(page).getByRole('button', { name: /포트 포워딩 \d/ })).toHaveCount(0);
});

test('a refusal is explained in the app’s words and nothing opens', async ({ page }) => {
  await open(page, {
    ports: { kind: 'ready', ports: [{ port: 8080, name: 'web', note: 'app' }] },
    started: { kind: 'refused', reason: 'forbidden' },
  });
  const dialog = await openFromPod(page);
  // One port: already chosen.
  await expect(dialog.getByRole('radio', { name: /8080/ })).toBeChecked();
  await dialog.getByRole('button', { name: '포워딩 시작', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('pods/portforward');
  await dialog.getByRole('button', { name: '취소' }).click();
  await expect(header(page).getByRole('button', { name: /포트 포워딩 \d/ })).toHaveCount(0);
});

test('a pod with no declared port takes a typed one', async ({ page }) => {
  await open(page, { started: { kind: 'open', forward: { ...opened, port: 3000 } } });
  const dialog = await openFromPod(page);
  await expect(dialog).toContainText('선언된 포트가 없습니다');
  await dialog.getByRole('textbox', { name: '포트 번호' }).fill('70000');
  await expect(dialog.getByRole('button', { name: '포워딩 시작', exact: true })).toBeDisabled();
  await dialog.getByRole('textbox', { name: '포트 번호' }).fill('3000');
  await page.keyboard.press('Enter');
  await expect(dialog).toContainText('127.0.0.1:18080');
  const [sent] = await calls(page, 'kube_port_forward_start');
  expect(sent.port).toBe(3000);
});

test('a forward that ends on its own leaves a note until dismissed', async ({ page }) => {
  await open(page, {
    ports: { kind: 'ready', ports: [{ port: 8080, name: 'web', note: 'app' }] },
    started: { kind: 'open', forward: opened },
  });
  const dialog = await openFromPod(page);
  await dialog.getByRole('button', { name: '포워딩 시작', exact: true }).click();
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(header(page).getByRole('button', { name: '포트 포워딩 1' })).toBeVisible();

  await page.evaluate(() =>
    window.__kube.emitForward?.({
      id: 'f1',
      ending: { kind: 'exited', message: 'error: lost connection to pod' },
    }),
  );
  await expect(header(page).getByRole('button', { name: /포트 포워딩 \d/ })).toHaveCount(0);
  const note = header(page).getByRole('status');
  await expect(note).toContainText('pod/api-1:8080 포워딩이 끝났습니다. error: lost connection');
  await header(page).getByRole('button', { name: '포워딩 안내 닫기' }).click();
  await expect(note).toHaveCount(0);
});

test('a service group offers its ports from the service', async ({ page }) => {
  await open(page, {
    ports: { kind: 'ready', ports: [{ port: 80, name: 'http', note: '→ 8080' }] },
  });
  await page.getByRole('combobox', { name: '묶기' }).selectOption('service');
  const row = page
    .getByRole('treeitem')
    .filter({ has: page.getByText('api-svc', { exact: true }) })
    .first();
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '요청 보내기… (포트 8443)' }).click();
  expect(await page.evaluate(() => window.__kube.handoffs)).toEqual([
    { kind: 'apiRequest', url: 'https://[fd00::55]:8443/', profileId: 'profile' },
  ]);
  expect(await calls(page, 'kube_port_forward_start')).toEqual([]);
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: /포트 포워딩/ }).click();
  const dialog = page.getByRole('dialog', { name: 'svc/api-svc 포트 포워딩' });
  await expect(dialog).toContainText('→ 8080');
  const [asked] = await calls(page, 'kube_port_forward_ports');
  expect(asked.target).toEqual({ namespace: 'web', kind: 'service', name: 'api-svc' });
});

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { showSidebarView } from '../native-workspace.mjs';

export async function testApiLoad(page, root, profileId = null, namespace = '', dataDir = null) {
  const invoke = (name, args) =>
    page.evaluate(([n, a]) => window.__TAURI_INTERNALS__.invoke(n, a), [name, args]);
  const name = 'Mock 성능 측정',
    mock = '정산 서비스';
  const path = await invoke('api_request_create', {
    root,
    name: '정산 읽기',
    document: {
      name: '정산 읽기',
      method: 'GET',
      url: 'http://app.invalid/ledger/42?fixture=raw-csv-query-marker',
      settings: { origin: 'local' },
      checks: [{ target: 'jsonPath', selector: '$.id', op: 'eq', expected: '42' }],
    },
  });
  await invoke('api_mock_save', {
    root,
    name: mock,
    document: {
      format: 1,
      protocol: 'http',
      bind: '127.0.0.1',
      port: 0,
      routes: [
        {
          method: 'GET',
          path: '/ledger/:id',
          rules: [
            { responses: [{ status: 200, body: '{"id":"{{request.path.id}}"}', delayMs: 4 }] },
          ],
        },
      ],
    },
  });
  await invoke('api_mock_start', { root, name: mock, options: {} });
  try {
    const spec = {
      format: 1,
      template: 'smoke',
      mock,
      model: 'open',
      monitors: profileId ? [{ profileId, namespace }] : [],
      rawSamples: true,
      maxUsers: 3,
      warmupSeconds: 0,
      stages: [{ seconds: namespace ? 8 : 3, target: 6, ramp: false }],
      scenarios: [{ name: '조회', weight: 1, requests: [path] }],
    };
    const catalog = (action, fields = {}) =>
      invoke('api_load_catalog', { root, query: { action, ...fields } });
    await catalog('save', { name, document: spec });
    await showSidebarView(page, 'API');
    await page.evaluate(() => window.dispatchEvent(new Event('dachsterm.api.loads')));
    const collection = page.getByRole('treeitem', {
      name: (await invoke('api_tree', { root })).name,
      exact: true,
    });
    if ((await collection.getAttribute('aria-expanded')) === 'false') await collection.click();
    await page.getByRole('treeitem', { name, exact: true }).click();
    const pane = page.getByTestId('api-load-pane');
    await pane.getByRole('button', { name: '실행', exact: true }).click();
    let history;
    await expect
      .poll(
        async () => {
          history = await catalog('history', { name });
          return history.items.length;
        },
        { timeout: 20000 },
      )
      .toBe(1);
    const item = history.items[0];
    assert.equal(item.final.phase, 'finished');
    assert.ok(item.final.total.count >= 4);
    assert.equal(item.final.total.errors, 0);
    assert.equal(item.final.rawSamples.enabled, true);
    assert.equal(item.final.rawSamples.written, item.final.total.count);
    assert.equal(item.final.rawSamples.dropped, 0);
    assert.equal(item.final.total.raw.p95, item.final.total.rawP95);
    if (dataDir) {
      const { id } = JSON.parse(await readFile(join(root, 'collection.json'), 'utf8'));
      const raw = await readFile(
        join(dataDir, 'api', id, 'load-results', item.id + '.samples.csv'),
        'utf8',
      );
      const [header, ...samples] = raw.trimEnd().split('\r\n');
      assert.equal(
        header,
        'time_ms,request,status,corrected_ms,raw_ms,received_bytes,sent_bytes,error',
      );
      assert.equal(samples.length, item.final.rawSamples.written);
      assert.ok(samples.every((s) => s.includes('"' + path + '",200,')));
      assert.ok(!raw.includes('raw-csv-query-marker') && !raw.includes('app.invalid'));
      console.log('PASS private raw sample CSV contains one measured row per completion');
    }
    assert.ok(item.final.total.statuses['200'] >= 4);
    assert.ok(item.final.total.p95 >= item.final.total.rawP95);
    const dashboardTab = pane.getByRole('tab', { name: '대시보드', exact: true });
    await expect(dashboardTab).toHaveAttribute('aria-selected', 'true');
    await expect(pane.locator('.api-load-graphs figure')).toHaveCount(6);
    await pane.getByRole('tab', { name: '실행 기록', exact: true }).click();
    await expect(pane.getByRole('table', { name: '실행 기록' })).toBeVisible();
    await expect(pane.locator('.api-load-dashboard')).toHaveCount(0);
    await pane.getByRole('button', { name: '기준선으로 지정', exact: true }).click();
    await expect.poll(async () => (await catalog('history', { name })).baseline).toBe(item.id);
    const record = await catalog('result', { id: item.id });
    assert.ok(record.events.length >= 2);
    assert.equal(record.summary.scope, 'inProcessMock');
    assert.ok(!('rows' in item.spec));
    await pane.getByRole('button', { name: '대시보드에서 보기' }).click();
    await expect(dashboardTab).toHaveAttribute('aria-selected', 'true');
    await expect(pane.locator('.api-load-kpis dd').first()).toHaveText(
      String(item.final.total.count),
    );
    await pane.getByRole('button', { name: '실행 기록으로 돌아가기' }).click();
    await expect(pane.getByRole('button', { name: '기준선 해제' })).toBeVisible();
    if (profileId) {
      const observation = record.events
        .flatMap((e) => e.observers ?? [])
        .find((s) => s.profileId === profileId && s.memoryTotal > 0 && typeof s.cpu === 'number');
      assert.ok(observation, 'expected CPU and memory sampled from the real OpenSSH session');
      console.log('PASS real SSH server CPU and memory share the persisted measurement timeline');
    }
    console.log(
      'PASS native in-process mock, scheduled arrivals, checks, persisted timeline and baseline',
    );
    await pane.getByRole('button', { name: '같은 조건 불러오기' }).click();
    await expect(pane.getByRole('combobox', { name: 'Mock 서버', exact: true })).toHaveValue(mock);
    return record;
  } finally {
    await invoke('api_mock_stop', { root, name: mock });
  }
}

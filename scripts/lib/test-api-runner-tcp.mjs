import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

// Exercise the runner with the loopback listener already owned by testApiTcp.
export async function testRunnerTcp(page, root, port) {
  const invoke = (command, args) =>
    page.evaluate(
      ([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a),
      [command, { root, ...args }],
    );
  const folder = 'TCP runner';
  await invoke('api_tree_apply', {
    action: { kind: 'create', parent: '', name: folder, itemKind: 'folder' },
  });
  const layout = 'Runner reply';
  await invoke('api_tcp_layout_save', {
    name: layout,
    fields: [{ name: 'message', kind: 'text', width: 6 }],
  });
  for (const name of ['Plain', 'Captured']) {
    const path = folder + '/' + name + '.req.json';
    await invoke('api_tree_apply', { action: { kind: 'createTcp', parent: folder, name } });
    const snap = await invoke('api_request_read', { path });
    const extract =
      name === 'Captured'
        ? [{ source: 'field', expression: 'message', name: 'runnerReceipt', scope: 'runtime' }]
        : [];
    await invoke('api_request_save', {
      path,
      revision: snap.revision,
      document: {
        ...snap.document,
        extract,
        tcp: {
          host: '127.0.0.1',
          port,
          timeoutMs: 5000,
          framing: { kind: 'raw' },
          encoding: 'utf8',
          receiveLayout: layout,
          templates: [{ name: 'Receipt', mode: 'text', content: 'echo' }],
        },
      },
    });
  }
  await page
    .getByRole('tabpanel', { name: 'API', exact: true })
    .getByRole('button', { name: '새로고침' })
    .click();
  await page.getByRole('treeitem', { name: folder, exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '실행…', exact: true }).click();
  const pane = page.locator('.api-runner:visible');
  await pane.getByRole('button', { name: '실행', exact: true }).click();
  await expect(pane.locator('.api-run-report-metrics')).toHaveAccessibleName(
    /^총 2건 · 통과 2 · 실패 0/,
  );
  const cells = pane.getByRole('button', { name: /^통과 ·/ });
  const detail = pane.locator('.api-run-cell');
  await cells.first().click();
  await expect(detail).toContainText('echo');
  await expect(detail).toContainText('message');
  await expect(detail).toContainText('응답');
  await cells.nth(1).click();
  await expect(detail.locator('pre').nth(0)).toContainText('••••');
  await expect(detail.locator('pre').nth(1)).toHaveText('••••');
  await expect(detail.locator('pre').last()).not.toContainText('응답');
  const [summary] = await invoke('api_runner_results', {});
  const saved = await invoke('api_runner_result', { id: summary.id });
  assert.ok(!JSON.stringify(saved).includes('echo') && !JSON.stringify(saved).includes('응답'));
  console.log(
    'PASS runner displays decoded TCP replies, masks both previews during extraction, and omits payloads from saved runs',
  );
}

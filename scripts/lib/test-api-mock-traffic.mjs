import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { showSidebarView } from '../native-workspace.mjs';

export async function testMockTraffic(page, root) {
  const name = 'Stopped log fixture';
  const invoke = (cmd, args) =>
    page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
  await invoke('api_mock_save', {
    root,
    name,
    document: {
      format: 1,
      protocol: 'http',
      bind: '127.0.0.1',
      port: 0,
      routes: [
        {
          method: 'POST',
          path: '/delivered',
          rules: [{ responses: [{ status: 201, body: '{"accepted":true}' }] }],
        },
      ],
    },
  });
  await showSidebarView(page, 'API');
  await page.evaluate(() => window.dispatchEvent(new Event('dachsterm.api.mocks')));
  const collection = page.getByRole('treeitem', {
    name: (await invoke('api_tree', { root })).name,
    exact: true,
  });
  if ((await collection.getAttribute('aria-expanded')) === 'false') await collection.click();
  const mock = page.getByRole('treeitem', { name, exact: true });
  await expect(mock).toHaveAttribute('aria-level', '2');
  await mock.focus();
  await mock.press('ArrowLeft');
  await expect(collection).toBeFocused();
  await collection.press('ArrowLeft');
  await expect(mock).toHaveCount(0);
  await collection.press('ArrowRight');
  await mock.press('Enter');
  const pane = page.locator('.api-mock-pane').filter({ hasText: name });
  let port;
  try {
    await pane.getByRole('button', { name: '시작', exact: true }).click();
    await expect
      .poll(async () => {
        port = (await invoke('api_mock_status', { root, name }))?.port;
        return port;
      })
      .toBeGreaterThan(0);
    const target = 'http://127.0.0.1:' + port + '/delivered';
    const response = await fetch(target, { method: 'POST', body: '{"quantity":2}' });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { accepted: true });
    await pane.getByRole('button', { name: '정지', exact: true }).click();
    await pane.getByRole('button', { name: '수신 로그', exact: true }).click();
    const row = pane.getByRole('button', { name: 'POST /delivered', exact: true });
    await expect(row).toBeVisible();
    await pane.getByRole('searchbox').fill('404');
    await expect(row).toHaveCount(0);
    await pane.getByRole('searchbox').fill('201');
    await row.click();
    const detail = page.getByRole('dialog', { name: 'POST /delivered', exact: true });
    await expect(detail).toContainText('quantity');
    await expect(detail).toContainText('accepted');
    await page.keyboard.press('Escape');
    await row.focus();
    await row.press('Shift+F10');
    await page.getByRole('menuitem', { name: 'API 요청으로 열기' }).click();
    const apiUrl = page.locator('.pane-cell.focused').getByTestId('api-url');
    await expect(apiUrl).toContainText(target);
    console.log(
      'PASS stopped Mock preserves the final request, status, body and assigned port for a new draft',
    );
  } finally {
    await invoke('api_mock_stop', { root, name });
  }
}

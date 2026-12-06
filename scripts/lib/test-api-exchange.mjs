import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';
import { answerPicker } from './native-picker.mjs';

export async function testApiExchange(page, pid, parent) {
  const invoke = (name, args) =>
    page.evaluate(([n, a]) => window.__TAURI_INTERNALS__.invoke(n, a), [name, args]);
  const spec = {
    openapi: '3.1.0',
    info: { title: 'Catalog Exchange', version: '1' },
    paths: {
      '/items': {
        get: {
          tags: ['catalog'],
          summary: 'List items',
          responses: { 200: { description: 'Items' } },
        },
      },
    },
  };
  let served = false;
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(spec), () => {
      served = true;
    });
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  try {
    await page.getByRole('button', { name: '컬렉션 추가' }).click();
    await page.getByRole('menuitem', { name: '가져오기', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('가져올 위치').selectOption('url');
    await dialog
      .getByRole('textbox', { name: 'URL' })
      .fill('http://127.0.0.1:' + server.address().port + '/spec');
    await dialog.getByRole('button', { name: '가져오기', exact: true }).click();
    // Picker automation is synchronous; let the local server flush the spec before starting it.
    await expect.poll(() => served).toBe(true);
    answerPicker(pid, 'API 컬렉션 폴더 선택', parent);
    await expect(dialog).toContainText('요청 1개');
    await dialog.getByRole('button', { name: '닫기', exact: true }).click();
    const root = (await invoke('api_collection_list')).find((p) => p.endsWith('Catalog Exchange'));
    assert.ok(root);
    const tree = await invoke('api_tree', { root });
    const req = tree.items[0].children[0];
    assert.equal(req.name, 'List items');
    const token = randomUUID();
    const report = await invoke('api_exchange_import', {
      root,
      text: JSON.stringify({
        _postman_variable_scope: 'environment',
        name: 'partner',
        values: [{ key: 'token', value: token, type: 'secret' }],
      }),
    });
    assert.equal(report.environments, 1);
    const env = await readFile(path.join(root, 'environments', 'partner.json'), 'utf8');
    assert.ok(!env.includes(token) && !JSON.stringify(report).includes(token));
    const exported = JSON.parse(await invoke('api_exchange_export', { root }));
    assert.match(exported.info.schema, /v2\.1/);
    assert.equal(exported.item[0].item[0].request.method, 'GET');
    console.log(
      'PASS native OpenAPI URL import and report, Postman environment secret omission and collection export',
    );
    const folder = page.getByRole('treeitem', { name: 'catalog', exact: true });
    if ((await folder.getAttribute('aria-expanded')) === 'false') await folder.click();
    await page.getByRole('treeitem').filter({ hasText: 'List items' }).dblclick();
    const editor = page
      .locator('.api-request-editor:visible')
      .filter({ has: page.locator('.api-request-title', { hasText: 'List items' }) });
    const address = editor.getByTestId('api-url').getByRole('textbox');
    await address.focus();
    await address.evaluate((el) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData(
        'text/plain',
        "curl -X PUT --url 'https://example.test/update' -H 'X-Test: one'",
      );
      el.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }),
      );
    });
    await page
      .getByRole('dialog')
      .getByRole('button', { name: '요청 바꾸기', exact: true })
      .click();
    await expect(editor.getByLabel('메서드', { exact: true })).toHaveValue('PUT');
    await page.keyboard.press('Control+s');
    await expect
      .poll(async () => JSON.parse(await readFile(path.join(root, req.path), 'utf8')).url)
      .toBe('https://example.test/update');
    console.log('PASS pasted curl confirmed in the URL editor and saved as an editable request');
  } finally {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
  }
}

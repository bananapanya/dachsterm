import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect } from '@playwright/test';

const legacyFile = (data) => path.join(data, 'api', 'history.json');
const legacyRows = [
  {
    path: '',
    method: 'GET',
    url: 'https://test.invalid/legacy?key=private',
    status: 204,
    elapsedMs: 1.25,
    timestamp: 1000,
  },
];
export async function seedLegacyHistory(data) {
  await mkdir(path.join(data, 'api'), { recursive: true });
  await writeFile(legacyFile(data), JSON.stringify(legacyRows));
}
function summaries(data) {
  const db = new DatabaseSync(path.join(data, 'sessions.sqlite3'), { readOnly: true });
  try {
    return db
      .prepare("SELECT id, url, status FROM api_request_history WHERE scope='' ORDER BY id DESC")
      .all();
  } finally {
    db.close();
  }
}
export async function testHistoryMigration(page, data) {
  const views = page.getByRole('tablist', { name: 'API 목록 보기' });
  await views.getByRole('tab', { name: '요청 기록' }).click();
  const legacy = page.locator('.api-history li').filter({ hasText: 'test.invalid/legacy' });
  await expect(legacy).toBeVisible();
  const imported = summaries(data).find((entry) => entry.status === 204);
  assert.ok(imported.id > 0);
  assert.equal(imported.url, 'https://test.invalid/legacy?key=***');
  await assert.rejects(readFile(legacyFile(data)), { code: 'ENOENT' });
  await legacy.locator('.api-history-entry').click();
  await legacy.locator('.api-history-entry').click();
  const reopened = page.getByRole('tab', { name: /test.invalid\/legacy/ });
  await expect(reopened).toHaveCount(1);
  await page.getByRole('button', { name: /test.invalid\/legacy.*닫기/ }).click();
  const confirmation = page.getByRole('dialog');
  if (await confirmation.count())
    await confirmation.getByRole('button', { name: '변경 내용 버리기' }).click();
  await legacy.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '요청 기록 삭제' }).click();
  await expect(legacy).toHaveCount(0);
  assert.ok(!summaries(data).some((e) => e.id === imported.id));
  // A backup restored after the deletion must not import the entry again.
  await seedLegacyHistory(data);
  await views.getByRole('tab', { name: '컬렉션' }).click();
}
export async function checkHistoryRestart(page, data) {
  const rows = await page.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke('api_history', { root: '' }),
  );
  assert.ok(rows.some((e) => e.url.includes('/first?') && e.status === 200));
  assert.ok(!rows.some((e) => e.url.includes('/legacy')));
  assert.ok(!summaries(data).some((e) => e.url.includes('/legacy')));
  await assert.rejects(readFile(legacyFile(data)), { code: 'ENOENT' });
  console.log(
    'PASS SQLite history migrates, masks query values and survives restart without restoring a deleted item',
  );
}

export async function testMeasureFromHistoryAndCollection(page) {
  const exchanges = [];
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const part of request) text += part;
    const sample = [request.method, request.url, request.headers['x-workspace'], text];
    exchanges.push(sample);
    const good =
      JSON.stringify(sample) ===
      JSON.stringify(['POST', '/replay-order?limit=7', 'staging', '{"count":3}']);
    response.writeHead(good ? 200 : 400).end();
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  try {
    await page.getByRole('button', { name: '새 API 요청', exact: true }).click();
    const editor = page.locator('.api-request-shell:visible');
    await editor.getByRole('combobox', { name: '메서드', exact: true }).selectOption('POST');
    await editor.getByTestId('api-url').getByRole('textbox').focus();
    await page.keyboard.insertText(
      'http://127.0.0.1:' + server.address().port + '/replay-order?limit=7',
    );
    await editor.getByRole('tab', { name: /^Headers/ }).click();
    await editor.getByLabel('1행 이름', { exact: true }).fill('X-Workspace');
    await editor.getByLabel('1행 값', { exact: true }).fill('staging');
    await editor.getByRole('tab', { name: 'Body', exact: true }).click();
    await editor.getByRole('radio', { name: 'Raw', exact: true }).check();
    await editor.locator('.api-body-editor').getByRole('textbox').focus();
    await page.keyboard.insertText('{"count":3}');
    await editor.getByRole('button', { name: '보내기', exact: true }).click();
    await expect(editor.getByRole('region', { name: '응답', exact: true })).toContainText('200 OK');
    await editor.getByRole('button', { name: '저장', exact: true }).click();
    await expect(editor.getByRole('button', { name: '저장', exact: true })).toBeDisabled();
    await editor.getByRole('button', { name: '보내기 옵션' }).click();
    await page.getByRole('menuitem', { name: '이 요청으로 API 성능 테스트…' }).click();
    const pane = page.getByTestId('api-server-measure').filter({ visible: true });
    const list = pane.locator('.api-measure-sources');
    for (const name of ['요청 기록', '컬렉션']) {
      if (name === '컬렉션') await pane.getByRole('tab', { name: '설정', exact: true }).click();
      await pane.getByRole('button', { name: '요청 변경' }).click();
      await list.getByRole('tab', { name, exact: true }).click();
      // Saving above creates a collection. Its filter mounts after the catalog is loaded.
      const scope = list.getByRole('combobox', { name: '컬렉션 필터' });
      await scope.selectOption('');
      await expect(scope).toHaveValue('');
      await list.getByRole('searchbox').fill('replay-order');
      await list
        .locator('.api-measure-source-list button')
        .filter({ hasText: 'replay-order' })
        .first()
        .click();
      await expect(pane.getByRole('region', { name: '선택한 요청' })).toContainText('X-Workspace');
      await pane.getByRole('spinbutton', { name: '요청 수', exact: true }).fill('1');
      await pane.getByRole('button', { name: '실행', exact: true }).click();
      await expect(
        pane
          .getByRole('table', { name: '요청별 측정 결과' })
          .getByRole('cell', { name: '200', exact: true }),
      ).toBeVisible();
    }
    assert.equal(exchanges.length, 3);
    assert.deepEqual(exchanges[1], exchanges[0]);
    assert.deepEqual(exchanges[2], exchanges[0]);
    console.log(
      'PASS history and collection replay preserve the POST body, required header and query at the receiving server',
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

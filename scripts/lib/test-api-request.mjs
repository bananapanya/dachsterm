import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect } from '@playwright/test';
import { testRequestFolders } from './test-api-request-folder.mjs';

export async function testFirstRequest(page) {
  const server = createServer((_req, res) => res.end('draft response'));
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  try {
    const address = page.getByTestId('api-url').getByRole('textbox');
    await expect(address).toBeVisible();
    await address.focus();
    await page.keyboard.insertText(
      'http://127.0.0.1:' + server.address().port + '/first?token=initial-value',
    );
    await page.getByRole('button', { name: '보내기', exact: true }).click();
    const response = page.getByRole('region', { name: '응답', exact: true });
    await expect(response).toContainText('200 OK');
    assert.deepEqual(
      await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('api_collection_list')),
      [],
    );
    const [history] = await page.evaluate(() =>
      window.__TAURI_INTERNALS__.invoke('api_history', { root: '' }),
    );
    assert.equal(history.method, 'GET');
    assert.equal(history.status, 200);
    assert.ok(history.url.includes('/first'));
    assert.ok(!history.url.includes('initial-value'));
    const tab = page
      .locator('.session-tab')
      .filter({ has: page.getByRole('tab', { name: /새 API 요청/ }) });
    await tab.getByRole('button', { name: /닫기/ }).click();
    await page.getByRole('button', { name: '변경 내용 버리기' }).click();
    await expect(tab).toHaveCount(0);
    console.log('PASS first sidebar request sends over HTTP with no open collection');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

// Both the server and the collection run locally and use fresh, disposable credentials.
export async function testSaveFirstCollection(page, data) {
  await page.getByRole('button', { name: '새 API 요청', exact: true }).click();
  const url = page.getByTestId('api-url').getByRole('textbox');
  await url.focus();
  await page.keyboard.insertText('http://127.0.0.1/status');
  const editor = page.locator('.api-request-shell:visible');
  await expect(editor.getByRole('button', { name: '폴더에 저장' })).toBeEnabled();
  await expect(editor.getByTestId('api-url').locator('.view-lines')).toContainText('/status');
  await page.keyboard.press('Control+s');
  const save = page.getByRole('dialog', { name: 'API 요청 저장' });
  await save.getByRole('textbox').fill('상태 조회');
  await save.getByRole('button', { name: '새 컬렉션 만들기' }).click();
  const create = page.getByRole('dialog', { name: '새 컬렉션 만들기' });
  await create.getByRole('textbox').fill('개인 요청');
  await create.getByRole('button', { name: '만들기', exact: true }).click();
  await expect(save.getByRole('textbox')).toHaveValue('상태 조회');
  await save.getByRole('button', { name: '저장', exact: true }).click();
  await expect(save).toBeHidden();
  const directory = path.join(data, 'api-collections', '개인 요청');
  assert.equal(
    JSON.parse(await readFile(path.join(directory, 'collection.json'), 'utf8')).name,
    '개인 요청',
  );
  assert.equal(
    JSON.parse(await readFile(path.join(directory, '상태 조회.req.json'), 'utf8')).url,
    'http://127.0.0.1/status',
  );
  const tab = page
    .locator('.session-tab')
    .filter({ has: page.getByRole('tab', { name: /상태 조회/ }) });
  await tab.getByRole('button', { name: /닫기/ }).click();
  await testRequestFolders(page, directory);
  await page.getByRole('treeitem', { name: '개인 요청', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '목록에서 닫기' }).click();
  console.log(
    'PASS save an unsaved request in a named default collection without picking a folder',
  );
}

export async function testApiRequest(page, root, file, privateDir) {
  const token = randomUUID(),
    session = randomUUID();
  let requests = 0,
    html = false;
  let historyDb;
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/redirect') {
      res.writeHead(302, {
        location: '/result',
        'set-cookie': 'visit=' + session + '; Path=/; HttpOnly',
      });
      res.end();
      return;
    }
    if (
      url.pathname !== '/result' ||
      req.headers.authorization !== 'Bearer ' + token ||
      req.headers.cookie !== 'visit=' + session
    ) {
      res.writeHead(403);
      res.end();
      return;
    }
    requests++;
    if (html) {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<p>local preview</p>');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ orders: [{ count: 42 }] }));
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  try {
    const disk = path.join(root, file);
    const url = 'http://127.0.0.1:' + server.address().port + '/redirect';
    const folder = page.getByRole('treeitem', { name: '접수', exact: true });
    if ((await folder.getAttribute('aria-expanded')) !== 'true') await folder.click();
    const request = page.getByRole('treeitem').filter({ hasText: '집계' });
    await request.dblclick();
    const editor = page.locator('.api-request-shell:visible');
    const method = editor.getByRole('combobox', { name: '메서드', exact: true });
    const address = editor.getByTestId('api-url').getByRole('textbox');
    await address.focus();
    await address.press('Control+a');
    await page.keyboard.insertText(url);
    await method.selectOption('GET');
    await page.getByRole('tab', { name: 'Auth', exact: true }).click();
    await page.getByLabel('인증 방식').selectOption('bearer');
    await page.getByLabel('토큰', { exact: true }).fill(token);
    await page.keyboard.press('Control+s');
    const saved = () => readFile(disk, 'utf8').then(JSON.parse);
    await expect.poll(async () => (await saved()).url).toBe(url);
    assert.equal((await saved()).auth.type, 'bearer');
    assert.ok(!(await readFile(disk, 'utf8')).includes(token));
    await page.keyboard.press('Control+Enter');
    const response = page.getByRole('region', { name: '응답', exact: true });
    await expect(response).toContainText('200 OK');
    await response.getByLabel('JSONPath').fill('$.orders[0].count');
    await expect(response.getByRole('tree')).toContainText('42');
    assert.equal(requests, 1);
    await response.getByRole('button', { name: '타임라인' }).click();
    await expect(response).toContainText('302');
    await expect(response).toContainText('첫 바이트 대기');
    await response.getByRole('button', { name: '보낸 요청' }).click();
    await expect(response).toContainText('authorization');
    assert.ok(!(await response.textContent()).includes(token));
    assert.ok(!(await response.textContent()).includes(session));
    await response.getByRole('button', { name: '쿠키', exact: true }).click();
    await expect(response).toContainText('visit');
    await response.getByRole('button', { name: '이 컬렉션의 쿠키 지우기' }).click();
    await expect(response).toContainText('저장된 쿠키가 없습니다.');
    if (!(await page.locator('.api-history').evaluate((details) => details.open)))
      await page.locator('.api-history summary').click();
    await expect(page.locator('.api-history li').filter({ hasText: '200' }).first()).toBeVisible();
    historyDb = new DatabaseSync(path.resolve(privateDir, '../..', 'sessions.sqlite3'));
    const storedHistory = () =>
      historyDb
        .prepare('SELECT * FROM api_request_history WHERE scope=? ORDER BY id DESC')
        .all(path.basename(privateDir));
    const before = storedHistory();
    assert.equal(before[0].status, 200);
    assert.equal(before[0].path, file.split(path.sep).join('/'));
    assert.ok(!JSON.stringify(before).includes(token) && !JSON.stringify(before).includes(session));
    await assert.rejects(readFile(path.join(privateDir, 'history.json')), { code: 'ENOENT' });
    console.log(
      'PASS native editor, redirect, Bearer, cookie replay/clear, JSONPath, timing and masked history',
    );
    // A private-history failure must not discard a response that the server already sent.
    historyDb.exec(
      "CREATE TRIGGER test_history_write_failure BEFORE INSERT ON api_request_history BEGIN SELECT RAISE(FAIL, 'simulated'); END",
    );
    html = true;
    await page.getByRole('button', { name: '보내기', exact: true }).click();
    await response.getByRole('button', { name: '본문', exact: true }).click();
    await response
      .getByRole('group', { name: '본문 표시 방식' })
      .getByRole('button', { name: '미리보기', exact: true })
      .click();
    await expect(response.frameLocator('iframe').locator('p')).toHaveText('local preview');
    await expect(response.locator('iframe')).toHaveAttribute('sandbox', '');
    await expect(editor.getByRole('alert')).toBeVisible();
    assert.deepEqual(storedHistory(), before);
    historyDb.exec('DROP TRIGGER test_history_write_failure');
    await method.selectOption('POST');
    await writeFile(disk, JSON.stringify({ ...(await saved()), method: 'HEAD', xExternal: 42 }));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByRole('button', { name: '디스크 버전 열기' })).toBeVisible();
    await page.getByRole('button', { name: '내 수정으로 저장' }).click();
    await expect.poll(async () => (await saved()).method).toBe('POST');
    assert.equal((await saved()).xExternal, 42);
    console.log(
      'PASS sandboxed HTML and conflict resolution preserving an external metadata field',
    );
    await method.selectOption('PATCH');
    await request.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '이름 바꾸기', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '이름 바꾸기' });
    await dialog.getByRole('textbox').fill('새 집계');
    await dialog.getByRole('button', { name: '이름 바꾸기', exact: true }).click();
    await expect(page.getByRole('tab', { name: /새 집계/ })).toBeVisible();
    await expect(method).toHaveValue('PATCH');
    await page.getByRole('button', { name: '내 수정으로 저장' }).click();
    await expect
      .poll(
        async () =>
          JSON.parse(await readFile(path.join(path.dirname(disk), '새 집계.req.json'), 'utf8'))
            .method,
      )
      .toBe('PATCH');
    console.log('PASS a dirty workspace tab follows the renamed request and saves at the new path');
  } finally {
    if (historyDb) {
      historyDb.exec('DROP TRIGGER IF EXISTS test_history_write_failure');
      historyDb.close();
    }
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
  }
}

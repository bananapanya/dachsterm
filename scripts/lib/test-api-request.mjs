import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect } from '@playwright/test';
import { mac } from './local-shell.mjs';
import { testRequestFolders } from './test-api-request-folder.mjs';

/** Whether anything is drawn in the element, for a frame whose content the page may not read. */
async function drawn(locator) {
  const { PNG } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle');
  const { data } = PNG.sync.read(await locator.screenshot());
  const seen = new Set();
  for (let at = 0; at < data.length; at += 4) seen.add(data.readUInt32BE(at));
  return seen.size > 8;
}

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
      .filter({ has: page.getByRole('tab', { name: /127\.0\.0\.1.*first/ }) });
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
  const primary = editor.getByRole('button', { name: '저장', exact: true });
  await expect(primary).toBeEnabled();
  await expect(editor.getByTestId('api-url').locator('.view-lines')).toContainText('/status');
  await page.keyboard.press('ControlOrMeta+s');
  await page.keyboard.press('ControlOrMeta+s');
  const managed = path.join(data, 'api-collections', '내 요청');
  const original = path.join(managed, '127.0.0.1-status.req.json');
  const disk = async (file) => JSON.parse(await readFile(file, 'utf8'));
  await expect
    .poll(async () => (await disk(original).catch(() => null))?.url)
    .toBe('http://127.0.0.1/status');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal((await disk(path.join(managed, 'collection.json'))).name, '내 요청');
  await expect(primary).toBeDisabled();
  assert.deepEqual(
    (await readdir(managed)).filter((f) => f.endsWith('.req.json')),
    ['127.0.0.1-status.req.json'],
  );
  const allocated = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const roots = await Promise.all(
      [0, 1].map(() => invoke('api_collection_new', { name: '내 요청', reuseManaged: true })),
    );
    const paths = await Promise.all(
      roots.map((root, i) =>
        invoke('api_request_create', {
          root,
          name: '동시 저장',
          uniqueName: true,
          document: { name: '동시 저장', method: 'GET', url: 'http://127.0.0.1/item/' + i },
        }),
      ),
    );
    return { roots, paths };
  });
  assert.equal(new Set(allocated.roots).size, 1);
  assert.deepEqual(
    new Set(allocated.paths),
    new Set(['동시 저장.req.json', '동시 저장 (2).req.json']),
  );
  for (const [index, file] of allocated.paths.entries())
    assert.equal((await disk(path.join(managed, file))).url, 'http://127.0.0.1/item/' + index);
  await editor.getByRole('combobox', { name: '메서드', exact: true }).selectOption('HEAD');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await disk(original)).method).toBe('HEAD');
  // Saving a copy never changes the original, even when the requested filename collides.
  await expect(primary).toBeDisabled();
  await editor.getByRole('button', { name: '저장 옵션' }).click();
  await page.getByRole('menuitem', { name: '다른 이름으로 저장…' }).click();
  const save = page.getByRole('dialog', { name: '다른 이름으로 저장' });
  const name = save.getByRole('textbox', { name: '요청 이름' });
  await expect(name).toHaveValue('127.0.0.1-status');
  await save.getByRole('button', { name: '저장', exact: true }).click();
  await expect(save.getByRole('alert')).toBeVisible();
  assert.equal((await disk(original)).method, 'HEAD');
  await name.fill('상태 조회');
  await save
    .getByRole('combobox', { name: '컬렉션', exact: true })
    .selectOption({ label: '새 컬렉션 만들기…' });
  await save.getByRole('textbox', { name: '컬렉션 이름' }).fill('개인 요청');
  await save.getByRole('button', { name: '저장', exact: true }).click();
  await expect(save).toBeHidden();
  const directory = path.join(data, 'api-collections', '개인 요청');
  const copy = path.join(directory, '상태 조회.req.json');
  assert.equal((await disk(copy)).url, (await disk(original)).url);
  await editor.getByRole('combobox', { name: '메서드', exact: true }).selectOption('PATCH');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await disk(copy)).method).toBe('PATCH');
  assert.equal((await disk(original)).method, 'HEAD');
  for (const title of [/상태 조회/, /127\.0\.0\.1-status/]) {
    const tab = page
      .locator('.session-tab')
      .filter({ has: page.getByRole('tab', { name: title }) });
    await tab.getByRole('button', { name: /닫기/ }).click();
    await expect(tab).toHaveCount(0);
  }
  await page.getByRole('treeitem', { name: '내 요청', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '목록에서 닫기' }).click();
  await testRequestFolders(page, directory);
  await page.getByRole('treeitem', { name: '상태 점검', exact: true }).focus();
  await page.getByRole('button', { name: '새 API 요청', exact: true }).click();
  await page.getByTestId('api-url').getByRole('textbox').focus();
  await page.keyboard.insertText('http://127.0.0.1/next');
  await editor.getByRole('button', { name: '저장', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await disk(path.join(directory, '상태 점검', '127.0.0.1-next.req.json')).catch(() => null))
          ?.url,
    )
    .toBe('http://127.0.0.1/next');
  await expect(primary).toBeDisabled();
  await page.getByRole('button', { name: /GET .*127\.0\.0\.1-next.*닫기/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('treeitem', { name: '개인 요청', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '목록에서 닫기' }).click();
  console.log(
    'PASS zero-dialog first save, Ctrl+S update, non-overwriting Save As and one-step named collection',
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
    await address.press('ControlOrMeta+a');
    await page.keyboard.insertText(url);
    await method.selectOption('GET');
    await page.getByRole('tab', { name: 'Auth', exact: true }).click();
    await page.getByLabel('인증 방식').selectOption('bearer');
    await page.getByLabel('토큰', { exact: true }).fill(token);
    await page.keyboard.press('ControlOrMeta+s');
    const saved = () => readFile(disk, 'utf8').then(JSON.parse);
    await expect.poll(async () => (await saved()).url).toBe(url);
    assert.equal((await saved()).auth.type, 'bearer');
    assert.ok(!(await readFile(disk, 'utf8')).includes(token));
    await page.keyboard.press('ControlOrMeta+Enter');
    const response = page.getByRole('region', { name: '응답', exact: true });
    await expect(response).toContainText('200 OK');
    await response.getByRole('button', { name: '트리', exact: true }).click();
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
    const views = page.getByRole('tablist', { name: 'API 목록 보기' });
    await views.getByRole('tab', { name: '요청 기록' }).click();
    await expect(page.locator('.api-history li').filter({ hasText: '200' }).first()).toBeVisible();
    await views.getByRole('tab', { name: '컬렉션' }).click();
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
    if (mac) {
      // The test channel reaches the app's own page only, not a sandboxed frame in it.
      await expect(response.locator('iframe')).toHaveAttribute('srcdoc', /<p>local preview<\/p>/);
      await expect.poll(() => drawn(response.locator('iframe'))).toBe(true);
    } else await expect(response.frameLocator('iframe').locator('p')).toHaveText('local preview');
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
    await page.getByRole('menuitem', { name: /^이름 바꾸기(?:\s*F2)?$/ }).click();
    const rename = page.getByRole('textbox', { name: '이름 바꾸기' });
    await rename.fill('새 집계');
    await rename.press('Enter');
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

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { expect } from '@playwright/test';

// Both the server and the collection run locally and use fresh, disposable credentials.
export async function testApiRequest(page, root, file, privateDir) {
  const token = randomUUID(),
    session = randomUUID();
  let requests = 0,
    html = false;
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
    await page.getByRole('treeitem').filter({ hasText: '접수' }).click();
    const request = page.getByRole('treeitem').filter({ hasText: '집계' });
    await request.dblclick();
    const address = page.getByTestId('api-url').getByRole('textbox');
    await address.focus();
    await address.press('Control+a');
    await page.keyboard.insertText(url);
    await page.getByLabel('메서드', { exact: true }).fill('GET');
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
    await page.getByText('요청 기록', { exact: true }).click();
    await expect(page.locator('.api-history li')).toContainText('200');
    const historyText = await readFile(path.join(privateDir, 'history.json'), 'utf8');
    assert.ok(!historyText.includes(token) && !historyText.includes(session));
    console.log(
      'PASS native editor, redirect, Bearer, cookie replay/clear, JSONPath, timing and masked history',
    );
    // A private-history failure must not discard a response that the server already sent.
    const historyFile = path.join(privateDir, 'history.json');
    await writeFile(historyFile, '{incomplete');
    html = true;
    await page.getByRole('button', { name: '보내기', exact: true }).click();
    await response.getByRole('button', { name: '본문', exact: true }).click();
    await response.getByLabel('본문 표시 방식').selectOption('preview');
    await expect(response.frameLocator('iframe').locator('p')).toHaveText('local preview');
    await expect(response.locator('iframe')).toHaveAttribute('sandbox', '');
    await expect(page.locator('.api-request-editor').getByRole('alert')).toBeVisible();
    assert.equal(await readFile(historyFile, 'utf8'), '{incomplete');
    await writeFile(historyFile, historyText);
    await page.getByLabel('메서드', { exact: true }).fill('POST');
    await writeFile(disk, JSON.stringify({ ...(await saved()), method: 'HEAD', xExternal: 42 }));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByRole('button', { name: '디스크 버전 열기' })).toBeVisible();
    await page.getByRole('button', { name: '내 수정으로 저장' }).click();
    await expect.poll(async () => (await saved()).method).toBe('POST');
    assert.equal((await saved()).xExternal, 42);
    console.log(
      'PASS sandboxed HTML and conflict resolution preserving an external metadata field',
    );
    await page.getByLabel('메서드', { exact: true }).fill('PATCH');
    await request.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '이름 바꾸기', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '이름 바꾸기' });
    await dialog.getByRole('textbox').fill('새 집계');
    await dialog.getByRole('button', { name: '이름 바꾸기', exact: true }).click();
    await expect(page.getByRole('tab', { name: /새 집계/ })).toBeVisible();
    await expect(page.getByLabel('메서드', { exact: true })).toHaveValue('PATCH');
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
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
  }
}

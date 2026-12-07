import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { expect } from '@playwright/test';
import { showSidebarView } from '../native-workspace.mjs';

export async function availablePort() {
  const socket = createServer();
  await new Promise((resolve, reject) =>
    socket.once('error', reject).listen(0, '127.0.0.1', resolve),
  );
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return port;
}
export async function registry(page) {
  await showSidebarView(page, 'API');
  await page.getByRole('tab', { name: 'Mock 서비스', exact: true }).click();
  return page.getByTestId('api-mock-services');
}
export const serviceRow = (list, name) =>
  list
    .getByRole('listitem')
    .filter({ has: list.page().getByRole('button', { name, exact: true }) });
export async function configurePort(pane, port) {
  await pane.locator('nav').getByRole('button', { name: '경로와 응답', exact: true }).click();
  await pane.getByRole('spinbutton', { name: /수신 포트/ }).fill(String(port));
  await pane.getByRole('button', { name: '저장', exact: true }).click();
  await expect(pane.getByRole('button', { name: '저장', exact: true })).toBeDisabled();
}

export async function testMockServices(page, restart) {
  let list = await registry(page);
  const first = 'Orders route fixture',
    second = 'Health route fixture';
  const fixedPort = await availablePort();
  async function create(name, routes, port) {
    await list.getByRole('textbox', { name: '서비스 이름' }).fill(name);
    await list.getByRole('button', { name: '새 서비스', exact: true }).click();
    const pane = page.locator('.api-mock-pane:visible');
    await expect(pane.locator('header strong')).toHaveText(name);
    for (const [i, [url, text]] of routes.entries()) {
      if (i) await pane.getByRole('button', { name: '경로 추가' }).click();
      await pane.getByRole('textbox', { name: '경로 패턴' }).fill(url);
      const summary = pane.locator('summary').filter({ hasText: '응답 설정을 JSON으로 편집' });
      const raw = pane.getByRole('textbox', { name: '응답 설정을 JSON으로 편집' });
      if (!(await raw.isVisible())) await summary.click();
      await raw.fill(JSON.stringify([{ responses: [{ status: 200, body: text }] }]));
    }
    await configurePort(pane, port);
    return serviceRow(list, name);
  }
  let a = await create(
    first,
    [
      ['/orders', 'ORDERS'],
      ['/stock', 'STOCK'],
    ],
    fixedPort,
  );
  let b = await create(second, [['/health', 'UP']], fixedPort);
  const start = async (row) => {
    await row.getByRole('button', { name: '시작', exact: true }).click();
    await expect(row.getByRole('button', { name: '정지', exact: true })).toBeVisible();
    const url = await row.locator('.api-mock-service-edit span').textContent();
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    return url;
  };
  const stop = async (row) => {
    await row.getByRole('button', { name: '정지', exact: true }).click();
    await expect(row.getByRole('button', { name: '시작', exact: true })).toBeVisible();
  };
  const read = async (origin, url, body) => {
    const response = await fetch(origin + url);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), body);
  };
  const firstOrigin = await start(a);
  await b.getByRole('button', { name: '시작', exact: true }).click();
  await expect(list.getByRole('alert')).toContainText(String(fixedPort));
  await expect(list.getByRole('alert')).toContainText('이미 사용 중');
  await read(firstOrigin, '/orders', 'ORDERS');
  await read(firstOrigin, '/stock', 'STOCK');
  await b.getByRole('button', { name: second, exact: true }).click();
  await configurePort(page.locator('.api-mock-pane:visible'), 0);
  const secondOrigin = await start(b);
  assert.notEqual(firstOrigin, secondOrigin);
  await read(secondOrigin, '/health', 'UP');
  await stop(a);
  await assert.rejects(fetch(firstOrigin + '/orders'));
  await read(secondOrigin, '/health', 'UP');
  await stop(b);
  page = await restart();
  list = await registry(page);
  a = serviceRow(list, first);
  b = serviceRow(list, second);
  await expect(a.getByRole('button', { name: '시작', exact: true })).toBeVisible();
  await expect(b.getByRole('button', { name: '시작', exact: true })).toBeVisible();
  const restored = await start(a);
  assert.equal(restored, firstOrigin);
  await read(restored, '/stock', 'STOCK');
  await stop(a);
  console.log(
    'PASS registered Mock services preserve routes and port after restart, bind two ports, and report conflicts',
  );
  return page;
}

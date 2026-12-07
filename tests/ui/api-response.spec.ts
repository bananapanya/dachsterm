import { expect, test } from '@playwright/test';

test('the unsent request uses the editor space until the first response opens the saved split', async ({
  page,
}) => {
  await page.setViewportSize({ width: 440, height: 630 });
  await page.addInitScript(() => localStorage.setItem('dachsterm.api.responsePosition', 'right'));
  await page.goto('/tests/ui/fixtures/api-request.html?headerTable');
  await page.getByRole('tab', { name: 'Body', exact: true }).click();
  await page.getByRole('radio', { name: 'Raw', exact: true }).check();
  const shell = page.locator('.api-request-pane');
  const editor = shell.locator('.api-request-editor');
  const empty = shell.locator('.api-response-empty');
  const resize = page.getByRole('separator', { name: '요청·응답 크기 조절' });
  await expect(empty).toContainText('요청을 보내면');
  await expect(resize).toHaveCount(0);
  const before = (await shell.boundingBox())!;
  const editing = (await editor.boundingBox())!;
  expect(editing.width).toBe(before.width);
  expect(before.height - editing.height).toBeLessThanOrEqual(44);
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  const response = page.getByRole('region', { name: '응답', exact: true });
  await expect(response).toContainText('200 OK');
  await expect(empty).toHaveCount(0);
  await expect(resize).toBeVisible();
  const request = (await editor.boundingBox())!;
  expect((await response.boundingBox())!.x).toBeGreaterThanOrEqual(request.x + request.width);
  await response.getByRole('button', { name: '응답을 아래에 표시' }).click();
  const stacked = (await editor.boundingBox())!;
  expect((await response.boundingBox())!.y).toBeGreaterThanOrEqual(stacked.y + stacked.height);
});

test('copy response body keeps the received text while the tree shows a filtered subset', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/tests/ui/fixtures/api-request.html?response=orders');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  const response = page.getByRole('region', { name: '응답', exact: true });
  await response.getByRole('button', { name: '트리', exact: true }).click();
  await response.getByLabel('JSONPath').fill('$[0].id');
  await expect(response.getByRole('tree')).toContainText('ORD-17');
  await expect(response.getByRole('tree')).not.toContainText('ORD-23');
  await response.getByRole('button', { name: '응답 본문 복사' }).press('Enter');
  await expect(response.getByRole('status')).toContainText('응답 본문을 복사했습니다.');
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain('"amount":12.50');
  expect(text).toContain('ORD-23');
  expect(text).not.toContain('\n');
});

test('large JSON waits for Pretty and keeps the rendered rows bounded while scrolling and filtering', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?response=large');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  const response = page.getByRole('region', { name: '응답' });
  await expect(response.getByRole('button', { name: '큰 응답을 코드로 열기' })).toBeVisible();
  await response.getByRole('button', { name: '트리', exact: true }).click();
  const optIn = response.getByRole('button', { name: '큰 응답을 트리로 열기' });
  await expect(optIn).toBeVisible();
  const tree = response.getByRole('tree');
  await expect(tree).toHaveCount(0);
  await optIn.click();
  await expect(tree.getByTitle('$', { exact: true })).toContainText('[6000]');
  await expect.poll(() => tree.evaluate((el) => el.scrollHeight / 24)).toBeLessThanOrEqual(100);
  await response.getByLabel('펼칠 깊이').selectOption('2');
  await expect
    .poll(() => tree.evaluate((el) => el.scrollHeight / el.clientHeight))
    .toBeGreaterThan(100);
  const rows = tree.getByRole('treeitem');
  // Only the viewport and a small overscan may be mounted, even with all 6,000 items expanded.
  await expect.poll(() => rows.count()).toBeLessThan(32);
  await tree.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(tree.getByTitle('$[5999]', { exact: true })).toBeVisible();
  await expect(tree.getByTitle('$[0]', { exact: true })).toHaveCount(0);
  await expect.poll(() => rows.count()).toBeLessThan(32);
  await response.getByLabel('JSONPath').fill('$[5999].number');
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute('title', '$[5999].number');
  await expect(rows).toHaveText(/5999$/);
});

test('XML honors the charset, XPath finds a value, and Raw and Compare render the two revisions', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?response=xml');
  const send = page.getByRole('button', { name: '보내기', exact: true });
  await send.click();
  const response = page.getByRole('region', { name: '응답' });
  await response.getByRole('button', { name: '트리', exact: true }).click();
  const xpath = response.getByLabel('XPath');
  const rows = response.getByRole('treeitem');
  await xpath.fill('string(/order/label)');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('주문');
  await response.getByLabel('표시 인코딩').selectOption('utf-8');
  await expect(rows).toContainText('�');
  await response.getByLabel('표시 인코딩').selectOption('euc-kr');
  await expect(rows).toContainText('주문');
  const view = response.getByRole('group', { name: '본문 표시 방식' });
  await view.getByRole('button', { name: '코드', exact: true }).click();
  await response.getByRole('button', { name: '서식', exact: true }).click();
  await expect(response.locator('.view-lines')).toContainText('<label>주문</label>');
  await expect(response.locator('.view-lines')).toContainText('<revision>v1</revision>');
  await send.click();
  await expect(view.getByRole('button', { name: '코드', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await view.getByRole('button', { name: '이전 응답과 비교', exact: true }).click();
  const diff = response.locator('.monaco-diff-editor');
  await expect(diff).toBeVisible();
  await expect(diff).toContainText('v1');
  await expect(diff).toContainText('v2');
});
test('a large SOAP fault can be read without covering the response viewer', async ({ page }) => {
  await page.setViewportSize({ width: 540, height: 760 });
  await page.goto('/tests/ui/fixtures/api-request.html?response=longFault');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  const response = page.locator('.api-response');
  const fault = response.getByRole('alert');
  await expect(fault).toContainText('Missing SKU');
  const verticalOverflow = await fault.evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(verticalOverflow).toBeGreaterThan(0);
  expect(await fault.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const body = response.locator('.api-response-body');
  expect((await body.boundingBox())!.height).toBeGreaterThan(80);
  await fault.locator('summary').click();
  await response.getByRole('button', { name: /헤더/ }).first().click();
  await expect(response.getByRole('table')).toContainText('Content-Type');
});

test('a SOAP fault code, reason and expanded detail identify an application error', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?response=fault');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'SOAP Fault' });
  await expect(alert).toContainText('SOAP Fault · s:Client');
  await expect(alert).toContainText('Missing SKU');
  await expect(alert.locator('pre')).toContainText('<sku>9</sku>');
});

test('HTML responses preserve the original source and offer formatted code and a sandboxed preview', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?response=html');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  const response = page.getByRole('region', { name: '응답', exact: true });
  await expect(response.getByLabel('XPath')).toHaveCount(0);
  const lines = response.locator('.view-lines .view-line');
  await expect(response.getByRole('button', { name: '서식', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect.poll(() => lines.count()).toBeGreaterThan(1);
  await response.getByRole('button', { name: '미리보기', exact: true }).click();
  await expect(response.frameLocator('iframe').locator('pre')).toHaveText('A  B', {
    useInnerText: true,
  });
  await response.getByRole('button', { name: '코드', exact: true }).click();
  await response.getByRole('button', { name: '서식', exact: true }).click();
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText('<!doctype html>');
});

test('two orders start formatted, preserve the raw number spelling, and retain keyboard tree expansion', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1320, height: 930 });
  await page.goto('/tests/ui/fixtures/api-request.html?response=orders');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  const response = page.getByRole('region', { name: '응답', exact: true });
  const lines = response.locator('.view-lines .view-line');
  const format = response.getByRole('button', { name: '서식', exact: true });
  await expect(format).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => lines.count()).toBeGreaterThan(3);
  await expect(response.locator('.view-lines')).toContainText('12.50');
  await format.click();
  await expect(format).toHaveAttribute('aria-pressed', 'false');
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText('"amount":12.50');
  const treeButton = response.getByRole('button', { name: '트리', exact: true });
  await treeButton.click();
  const tree = response.getByRole('tree');
  const first = tree.getByTitle('$[0]', { exact: true });
  const second = tree.getByTitle('$[1]', { exact: true });
  const leaf = tree.getByTitle('$[0].item.sku', { exact: true });
  await expect(leaf).toContainText('A-3');
  await expect(tree.getByTitle('$[1].item.sku', { exact: true })).toContainText('B-8');
  await first.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(first).toHaveAttribute('aria-expanded', 'false');
  await expect(leaf).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(second).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tree.getByTitle('$[1].id', { exact: true })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(second).toBeFocused();
  await response.getByRole('button', { name: '코드', exact: true }).click();
  await expect(lines).toHaveCount(1);
  await treeButton.click();
  await expect(first).toHaveAttribute('aria-expanded', 'false');
  await expect(second).toHaveAttribute('tabindex', '0');
  await second.press('Home');
  await expect(tree.getByTitle('$', { exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await expect(tree.getByTitle('$[1].item.units', { exact: true })).toBeFocused();
});

test('a malformed JSON response keeps its source visible', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-request.html?response=invalid');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  const response = page.getByRole('region', { name: '응답', exact: true });
  await expect(response.getByRole('status').filter({ hasText: '수신한 원문' })).toBeVisible();
  await expect(response.locator('.view-lines')).toContainText('{"incomplete":');
});

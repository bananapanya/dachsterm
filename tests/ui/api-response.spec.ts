import { expect, test } from '@playwright/test';

test('large JSON waits for Pretty and keeps the rendered rows bounded while scrolling and filtering', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-request.html?response=large');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  const response = page.getByRole('region', { name: '응답' });
  const optIn = response.getByRole('button', { name: '큰 응답을 트리로 열기' });
  await expect(optIn).toBeVisible();
  const tree = response.getByRole('tree');
  await expect(tree).toHaveCount(0);
  await optIn.click();
  await expect(tree.getByTitle('$', { exact: true })).toContainText('[6000]');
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
  await view.getByRole('button', { name: '원문', exact: true }).click();
  await expect(response.locator('.view-lines')).toContainText('<label>주문</label>');
  await expect(response.locator('.view-lines')).toContainText('<revision>v1</revision>');
  await send.click();
  await expect(xpath).toBeVisible();
  await view.getByRole('button', { name: '이전 응답과 비교', exact: true }).click();
  const diff = response.locator('.monaco-diff-editor');
  await expect(diff).toBeVisible();
  await expect(diff).toContainText('v1');
  await expect(diff).toContainText('v2');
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
  await expect(response.getByRole('button', { name: '서식 보기', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect.poll(() => lines.count()).toBeGreaterThan(1);
  await response.getByRole('button', { name: '미리보기', exact: true }).click();
  await expect(response.frameLocator('iframe').locator('pre')).toHaveText('A  B', {
    useInnerText: true,
  });
  await response.getByRole('button', { name: '원문', exact: true }).click();
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText('<!doctype html>');
});

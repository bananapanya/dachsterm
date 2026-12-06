import { expect, test } from '@playwright/test';
test('mock condition and sequential replies can be edited and reprioritized', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-performance.html');
  await page.getByRole('button', { name: '조건 추가' }).click();
  await page.getByLabel('비교할 필드').fill('query.amount');
  await page.getByLabel('연산', { exact: true }).selectOption('gt');
  await page.getByLabel('기댓값').fill('100');
  await page.getByRole('button', { name: '순차 응답 추가' }).click();
  await page.getByLabel('상태 코드').nth(1).fill('503');
  await page.getByRole('button', { name: '규칙 추가' }).click();
  await page.getByRole('button', { name: '우선순위 올리기' }).click();
  const routes = JSON.parse(await page.getByTestId('routes').innerText());
  expect(routes[0].rules[1].conditions).toEqual([
    { field: 'query.amount', op: 'gt', value: '100' },
  ]);
  expect(routes[0].rules[1].responses.map((r: { status: number }) => r.status)).toEqual([200, 503]);
});
test('dashboard filters a request and exposes cumulative latency bins', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-performance.html');
  const dash = page.locator('.api-load-dashboard');
  await dash.getByLabel('요청 흐름').selectOption('orders.req.json');
  await expect(dash.getByRole('img', { name: /p50 ms, p95 ms/ })).toBeVisible();
  await dash.getByText('분포', { exact: true }).click();
  await expect(dash.getByRole('columnheader', { name: 'CDF %' })).toBeVisible();
  await expect(dash.getByRole('cell', { name: '75', exact: true })).toBeVisible();
});

import { expect, test, type Locator, type Page } from '@playwright/test';

async function dragRequestInto(page: Page, source: Locator, target: Locator) {
  await source.scrollIntoViewIfNeeded();
  const from = (await source.boundingBox())!;
  const to = (await target.boundingBox())!;
  const x = from.x + from.width / 2,
    y = from.y + from.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 12, y, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
}

test('collection and history actions prepare the original request and dropping replaces only the visible measurement selection', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-collections.html?workspace&tree&history');
  await page.getByRole('tab', { name: 'API', exact: true }).click();
  const views = page.getByRole('tablist', { name: 'API 목록 보기' });
  const collection = views.getByRole('tab', { name: '컬렉션' }),
    history = views.getByRole('tab', { name: '요청 기록' });
  const find = page.getByRole('searchbox', { name: '요청 찾기' });
  await find.fill('invoice');
  const invoice = page.getByRole('treeitem', { name: /Invoice/ });
  await invoice.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'API 성능 테스트', exact: true }).press('Enter');
  const pane = page.getByTestId('api-server-measure').filter({ visible: true });
  const selected = pane.getByRole('region', { name: '선택한 요청' });
  await expect(selected).toContainText('https://example.test/invoice');
  const tabs = page.getByRole('tab', { name: /API 성능 테스트/ });
  await expect(tabs).toHaveCount(1);
  await history.click();
  const order = page.locator('.api-history-entry').filter({ hasText: 'example.test/order' });
  await dragRequestInto(page, order, pane.locator('h2'));
  await expect(selected).toContainText('example.test/order');
  await expect(tabs).toHaveCount(1);
  await expect(page.getByRole('region', { name: '저장할 폴더' })).toHaveCount(0);
  await collection.click();
  await dragRequestInto(page, invoice, pane.locator('h2'));
  await expect(selected).toContainText('https://example.test/invoice');
  await history.click();
  await order.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'API 성능 테스트', exact: true }).click();
  await expect(tabs).toHaveCount(2);
  await expect(selected).toContainText('example.test/order');
  expect(await page.evaluate(() => Reflect.get(window, 'apiExchangeCalls'))).toEqual([]);
});

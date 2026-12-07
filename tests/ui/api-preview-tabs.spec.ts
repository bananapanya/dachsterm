import { expect, test, type Page } from '@playwright/test';

const items = (page: Page) => page.locator('.tab-strip [data-tab-key^="api:"]');
const row = (page: Page, number: number) =>
  page.getByRole('treeitem', { name: 'GET 상태 ' + number, exact: true });
const tab = (page: Page, number: number) =>
  page.getByRole('tab', { name: 'GET 상태 ' + number, exact: true });
const sendCount = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { apiExchangeCalls: { command: string }[] }).apiExchangeCalls.filter(
        (call) => call.command === 'api_send',
      ).length,
  );

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 780 });
  await page.goto(
    '/tests/ui/fixtures/api-collections.html?workspace&tree&tabTree&history&previewTabs',
  );
  await page.getByRole('tab', { name: 'API', exact: true }).click();
  await expect(items(page)).toHaveCount(1);
});

test('five collection requests and then history share one preview until a row or tab is kept', async ({
  page,
}) => {
  for (let i = 0; i < 5; i++) {
    await row(page, i).click();
    await expect(tab(page, i)).toHaveAttribute('title', /미리보기/);
    await expect(items(page)).toHaveCount(1);
  }
  const views = page.getByRole('tablist', { name: 'API 목록 보기' });
  await views.getByRole('tab', { name: '요청 기록' }).click();
  const order = page.locator('.api-history-entry').filter({ hasText: '/order?' });
  const status = page.locator('.api-history-entry').filter({ hasText: '/status' });
  await order.click();
  await expect(tab(page, 4)).toHaveCount(0);
  const orderTab = page.getByRole('tab', { name: 'POST example.test/order', exact: true });
  const statusTab = page.getByRole('tab', { name: 'GET example.test/status', exact: true });
  await expect(orderTab).toHaveAttribute('title', /미리보기/);
  await status.dblclick();
  await expect(statusTab).toHaveCount(1);
  await expect(statusTab).not.toHaveAttribute('title', /미리보기/);
  await expect(orderTab).toHaveCount(0);
  await expect(items(page)).toHaveCount(1);
  await order.click();
  await orderTab.dblclick();
  await expect(orderTab).not.toHaveAttribute('title', /미리보기/);
  await views.getByRole('tab', { name: '컬렉션' }).click();
  await row(page, 4).click();
  await expect(items(page)).toHaveCount(3);
  await expect(orderTab).toHaveCount(1);
  await expect(statusTab).toHaveCount(1);
  expect(await sendCount(page)).toBe(0);
});

test('editing protects the draft and double-click or explicit new tab preserves only the chosen copies', async ({
  page,
}) => {
  await row(page, 0).click();
  await page.getByRole('tab', { name: '요청 설명' }).click();
  const notes = page.getByRole('textbox', { name: '요청 설명' });
  await notes.fill('Keep this edited request.');
  await expect(notes).toHaveValue('Keep this edited request.');
  const edited = page.getByRole('tab', { name: 'GET 상태 0 저장 안 됨' });
  await expect(edited).not.toHaveAttribute('title', /미리보기/);
  await row(page, 1).click();
  await row(page, 2).dblclick();
  await expect(tab(page, 1)).toHaveCount(0);
  await expect(tab(page, 2)).toHaveCount(1);
  await expect(tab(page, 2)).not.toHaveAttribute('title', /미리보기/);
  await row(page, 3).click();
  await row(page, 3).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '새 탭으로 열기' }).click();
  await expect(tab(page, 3)).toHaveCount(2);
  await row(page, 4).click();
  await expect(tab(page, 3)).toHaveCount(1);
  await expect(tab(page, 3)).not.toHaveAttribute('title', /미리보기/);
  await edited.click();
  await expect(row(page, 0)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('textbox', { name: '요청 설명' })).toHaveValue(
    'Keep this edited request.',
  );
  expect(await sendCount(page)).toBe(0);
});

test('a pending request and its completed response survive browsing and returning to the tab', async ({
  page,
}) => {
  await row(page, 0).click();
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect.poll(() => sendCount(page)).toBe(1);
  await expect(tab(page, 0)).not.toHaveAttribute('title', /미리보기/);
  await row(page, 1).click();
  await expect(tab(page, 1)).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 0)).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-finish-preview-send')));
  await row(page, 2).click();
  await tab(page, 0).click();
  await expect(page.getByText('200 OK', { exact: true })).toBeVisible();
  await expect(page.locator('.api-response:visible')).toContainText('preview-result');
  await expect(row(page, 0)).toHaveAttribute('aria-selected', 'true');
  expect(await sendCount(page)).toBe(1);
});

test('each split pane replaces only its own preview', async ({ page }) => {
  await row(page, 0).click();
  await page.getByRole('button', { name: '새 API 요청' }).click();
  await page.keyboard.press('Control+Shift+P');
  const palette = page.getByRole('dialog', { name: '명령 팔레트' });
  await palette.getByRole('combobox').fill('모든 탭 좌우');
  await palette.getByRole('option', { name: /모든 탭 좌우/ }).click();
  const strips = page.locator('.tab-strip');
  await expect(strips).toHaveCount(2);
  const original = strips.filter({ has: tab(page, 0) });
  const other = strips.filter({ has: page.getByRole('tab', { name: 'GET 새 API 요청' }) });
  await other.getByRole('tab', { name: 'GET 새 API 요청' }).click();
  await row(page, 1).click();
  await expect(other.getByRole('tab', { name: 'GET 상태 1' })).toHaveAttribute('title', /미리보기/);
  await row(page, 2).click();
  await expect(tab(page, 1)).toHaveCount(0);
  await expect(original.getByRole('tab', { name: 'GET 상태 0' })).toHaveAttribute(
    'title',
    /미리보기/,
  );
  await tab(page, 0).click();
  await row(page, 3).click();
  await expect(tab(page, 0)).toHaveCount(0);
  await expect(other.getByRole('tab', { name: 'GET 상태 2' })).toHaveCount(1);
  await expect(items(page)).toHaveCount(3);
});

test('dropping a history entry into a collection leaves the open request preview in place', async ({
  page,
}) => {
  await row(page, 0).click();
  await page.getByRole('tab', { name: '요청 기록', exact: true }).click();
  const order = page.locator('.api-history-entry').filter({ hasText: '/order?' });
  const source = (await order.boundingBox())!;
  const x = source.x + source.width / 2;
  const y = source.y + source.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 12, y, { steps: 3 });
  const folder = page
    .getByRole('region', { name: '저장할 폴더' })
    .getByText('Billing', { exact: true });
  await expect(folder).toBeVisible();
  const target = (await folder.boundingBox())!;
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByRole('treeitem', { name: /example.test-order/ })).toBeVisible();
  await expect(tab(page, 0)).toHaveAttribute('aria-selected', 'true');
  await expect(tab(page, 0)).toHaveAttribute('title', /미리보기/);
  await expect(items(page)).toHaveCount(1);
  expect(await sendCount(page)).toBe(0);
});

import { expect, test } from '@playwright/test';

test('the active request tab reveals its exact collection path and a tab close selects the surviving request', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 640 });
  await page.goto('/tests/ui/fixtures/api-collections.html?workspace&tree&tabTree');
  await page.getByRole('tab', { name: 'API', exact: true }).click();
  const sidebar = page.getByRole('tabpanel', { name: 'API', exact: true });
  const tree = sidebar.getByRole('tree', { name: '컬렉션' });
  const selected = tree.getByRole('treeitem', { selected: true });
  const orders = tree.getByRole('treeitem', { name: '주문', exact: true });
  const billing = tree.getByRole('treeitem', { name: 'Billing', exact: true });
  const invoice = tree.getByRole('treeitem', { name: /GET Invoice/ });
  const shipping = tree.getByRole('treeitem', { name: '배송', exact: true });
  const outgoing = tree.getByRole('treeitem', { name: '출고', exact: true });
  const dispatch = tree.getByRole('treeitem', { name: /POST Dispatch/ });
  const invoiceTab = page.getByRole('tab', { name: 'GET Invoice', exact: true });
  const dispatchTab = page.getByRole('tab', { name: 'POST Dispatch', exact: true });
  await expect(selected).toHaveCount(0);
  await billing.click();
  await invoice.dblclick();
  await expect(invoiceTab).toHaveAttribute('aria-selected', 'true');
  await expect(selected).toHaveCount(1);
  await expect(invoice).toHaveAttribute('aria-selected', 'true');
  await outgoing.click();
  await dispatch.dblclick();
  await expect(dispatchTab).toHaveAttribute('aria-selected', 'true');
  await expect(dispatch).toHaveAttribute('aria-selected', 'true');
  await expect(invoice).toHaveAttribute('aria-selected', 'false');
  await billing.click();
  await orders.click();
  await outgoing.click();
  await shipping.click();
  await invoiceTab.click();
  await expect(orders).toHaveAttribute('aria-expanded', 'true');
  await expect(billing).toHaveAttribute('aria-expanded', 'true');
  await expect(invoice).toHaveAttribute('aria-selected', 'true');
  await expect(invoice).toBeInViewport();
  await expect(invoiceTab).toBeFocused();
  const search = sidebar.getByRole('searchbox', { name: '요청 찾기' });
  await search.fill('Invoice');
  await invoiceTab.click();
  await expect(search).toHaveValue('Invoice');
  await invoiceTab.press('ArrowRight');
  await expect(search).toHaveValue('');
  await expect(outgoing).toHaveAttribute('aria-expanded', 'true');
  await expect(dispatch).toHaveAttribute('aria-selected', 'true');
  await expect(dispatch).toBeInViewport();
  const views = sidebar.getByRole('tablist', { name: 'API 목록 보기' });
  await views.getByRole('tab', { name: '요청 기록' }).click();
  await expect(views.getByRole('tab', { name: '요청 기록' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await dispatchTab.click();
  await expect(views.getByRole('tab', { name: '컬렉션' })).toHaveAttribute('aria-selected', 'true');
  await expect(dispatch).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: /POST Dispatch.*닫기/ }).click();
  await expect(invoiceTab).toHaveAttribute('aria-selected', 'true');
  await expect(invoice).toHaveAttribute('aria-selected', 'true');
  await expect(invoice).toBeInViewport();
  await sidebar.getByRole('button', { name: '새 API 요청' }).click();
  await expect(selected).toHaveCount(0);
  await invoiceTab.click();
  await expect(invoice).toHaveAttribute('aria-selected', 'true');
  await sidebar.getByRole('button', { name: '성능 테스트' }).click();
  await expect(selected).toHaveCount(0);
});

test('switching focused split editors follows the visible request and preserves editor focus', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 780 });
  await page.goto('/tests/ui/fixtures/api-collections.html?workspace&tree&tabTree');
  await page.getByRole('tab', { name: 'API', exact: true }).click();
  const tree = page.getByRole('tree', { name: '컬렉션' });
  await tree.getByRole('treeitem', { name: 'Billing', exact: true }).click();
  const invoice = tree.getByRole('treeitem', { name: /GET Invoice/ });
  await invoice.press('Enter');
  await tree.getByRole('treeitem', { name: '출고', exact: true }).click();
  const dispatch = tree.getByRole('treeitem', { name: /POST Dispatch/ });
  await dispatch.press('Enter');
  await page.getByRole('button', { name: /새 API 요청.*닫기/ }).click();
  await page.keyboard.press('Control+Shift+P');
  const palette = page.getByRole('dialog', { name: '명령 팔레트' });
  await palette.getByRole('combobox').fill('모든 탭 좌우');
  await palette.getByRole('option', { name: /모든 탭 좌우/ }).click();
  const settings = (name: string) =>
    page
      .locator('.pane-cell')
      .filter({ has: page.getByText(name, { exact: true }) })
      .getByRole('tab', { name: 'Auth' });
  const invoiceSettings = settings('Invoice');
  const dispatchSettings = settings('Dispatch');
  await expect(invoiceSettings).toBeVisible();
  await expect(dispatchSettings).toBeVisible();
  await invoiceSettings.click();
  await expect(invoice).toHaveAttribute('aria-selected', 'true');
  await expect(invoiceSettings).toBeFocused();
  await dispatchSettings.click();
  await expect(dispatch).toHaveAttribute('aria-selected', 'true');
  await expect(dispatchSettings).toBeFocused();
  await page.getByRole('button', { name: /POST Dispatch.*닫기/ }).click();
  await expect(invoice).toHaveAttribute('aria-selected', 'true');
  await expect(tree.getByRole('treeitem', { selected: true })).toHaveCount(1);
});

test('Mock, Load and request tabs reveal their own same-named row without opening a different sidebar', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-collections.html?workspace&tree&tabCatalog');
  const sidebar = page.getByRole('tablist', { name: '사이드바 보기' });
  const api = sidebar.getByRole('tab', { name: 'API' });
  await api.click();
  const tree = page.getByRole('tree', { name: '컬렉션' });
  const root = tree.getByRole('treeitem', { name: '주문' });
  const request = tree.getByRole('treeitem', { name: 'GET Invoice' });
  const catalogItem = (kind: string) =>
    tree
      .getByRole('treeitem', { name: 'Invoice', exact: true })
      .filter({ has: page.getByText(kind, { exact: true }) });
  const mock = catalogItem('Mock');
  const load = catalogItem('Load');
  await tree.getByRole('treeitem', { name: 'Billing' }).click();
  await request.press('Enter');
  await mock.click();
  await expect(mock).toHaveAttribute('aria-selected', 'true');
  await load.click();
  await expect(load).toHaveAttribute('aria-selected', 'true');
  const mockTab = page.getByRole('tab', { name: 'Mock Invoice', exact: true });
  const loadTab = page.getByRole('tab', { name: 'Load Invoice', exact: true });
  await root.click();
  await mockTab.click();
  await expect(root).toHaveAttribute('aria-expanded', 'true');
  await expect(mock).toHaveAttribute('aria-selected', 'true');
  await expect(request).toHaveAttribute('aria-selected', 'false');
  await expect(load).toHaveAttribute('aria-selected', 'false');
  await sidebar.getByRole('tab', { name: '연결' }).click();
  await loadTab.click();
  await expect(sidebar.getByRole('tab', { name: '연결' })).toHaveAttribute('aria-selected', 'true');
  await api.click();
  await expect(load).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: /Load Invoice.*닫기/ }).click();
  await expect(mock).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: /Mock Invoice.*닫기/ }).click();
  await expect(request).toHaveAttribute('aria-selected', 'true');
  await expect(tree.getByRole('treeitem', { selected: true })).toHaveCount(1);
});

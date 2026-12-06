import { expect, test } from '@playwright/test';

test('the API sidebar is reachable from the view tabs with a keyboard', async ({ page }) => {
  await page.goto('/');
  const tabs = page.getByRole('tablist', { name: '사이드바 보기' });
  await tabs.getByRole('tab', { name: '연결' }).focus();
  await page.keyboard.press('End');
  const api = tabs.getByRole('tab', { name: 'API' });
  await expect(api).toBeFocused();
  await expect(page.getByRole('tabpanel', { name: 'API' })).toBeVisible();
  await page.keyboard.press('Home');
  await expect(tabs.getByRole('tab', { name: '연결' })).toBeFocused();
});

test('create in the chosen folder, close the collection and open it again', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-collections.html');
  const add = page.getByRole('button', { name: '컬렉션 추가' });
  await add.click();
  await page.getByRole('menuitem', { name: '새 컬렉션 만들기' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('textbox')).toHaveValue('주문');
  await dialog.getByRole('textbox').fill('개발 API');
  await dialog.getByRole('button', { name: '만들기', exact: true }).click();
  const row = page.getByRole('treeitem', { name: '개발 API' });
  await row.focus();
  await row.press('Shift+F10');
  await page.getByRole('menuitem', { name: '목록에서 닫기' }).click();
  await expect(row).toHaveCount(0);
  await add.click();
  await page.getByRole('menuitem', { name: '기존 컬렉션 폴더 열기' }).click();
  await expect(row).toBeVisible();
});

test('search reveals nested requests and preserves keyboard expansion and focus', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-collections.html?tree');
  const tree = page.getByRole('tree');
  const root = tree.getByRole('treeitem', { name: '주문', exact: true });
  const folder = tree.getByRole('treeitem', { name: 'Billing' });
  const invoice = tree.getByRole('treeitem', { name: /Invoice/ });
  const broken = tree.getByRole('treeitem', { name: /broken.req.json/ });
  await root.focus();
  await root.press('ArrowRight');
  await expect(folder).toBeFocused();
  await folder.press('ArrowRight');
  await expect(invoice).toBeVisible();
  await folder.press('i');
  await expect(invoice).toBeFocused();
  await invoice.press('ArrowLeft');
  await expect(folder).toBeFocused();
  await folder.press('ArrowLeft');
  await expect(invoice).toHaveCount(0);
  const search = page.getByRole('searchbox', { name: '요청 찾기' });
  await search.fill('invoice');
  await expect(invoice).toBeVisible();
  await expect(broken).toHaveCount(0);
  await search.fill('');
  await expect(invoice).toHaveCount(0);
  await folder.focus();
  await folder.press('End');
  await expect(broken).toBeFocused();
  await broken.press('Home');
  await expect(root).toBeFocused();
});

test('a damaged request exposes its raw source as its only menu action', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/api-collections.html?tree');
  const broken = page.getByRole('treeitem', { name: /broken.req.json/ });
  await expect(broken.getByLabel('읽기 오류')).toBeVisible();
  await broken.focus();
  await broken.press('Shift+F10');
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveCount(1);
  await menu.getByRole('menuitem', { name: '원문 보기' }).click();
  const dialog = page.getByRole('dialog', { name: '원문 보기' });
  await expect(dialog).toContainText('{unfinished');
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

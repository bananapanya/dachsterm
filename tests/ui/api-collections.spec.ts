import { expect, test } from '@playwright/test';

test('the API sidebar is reachable from the view tabs with a keyboard', async ({ page }) => {
  await page.goto('/');
  const tabs = page.getByRole('tablist', { name: '사이드바 보기' });
  await tabs.getByRole('tab', { name: '연결' }).focus();
  await page.keyboard.press('End');
  const api = tabs.getByRole('tab', { name: 'API' });
  await expect(api).toBeFocused();
  await expect(page.getByRole('tabpanel', { name: 'API' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: '메서드', exact: true })).toHaveValue('GET');
  await expect(page.getByTestId('api-url')).toBeVisible();
  await expect(page.getByRole('button', { name: '보내기', exact: true })).toBeVisible();
  await page.keyboard.press('Home');
  await expect(tabs.getByRole('tab', { name: '연결' })).toBeFocused();
});

test('narrow keyboard entry closes the drawer and focuses the opened request', async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 720 });
  await page.goto('/');
  const drawer = page.locator('#workspace-sidebar');
  await page.locator('[aria-controls="workspace-sidebar"]').click();
  await drawer.getByRole('tab', { name: '연결' }).focus();
  await page.keyboard.press('End');
  await expect(drawer.getByRole('tab', { name: 'API' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(drawer).toBeHidden();
  await expect(page.getByRole('tab', { name: /GET 새 API 요청/ })).toBeFocused();
  await expect(page.getByRole('button', { name: '보내기', exact: true })).toBeVisible();
});

test('opening API resumes the last active tab and closes an untouched first request directly', async ({
  page,
}) => {
  await page.goto('/');
  const api = page.getByRole('tab', { name: 'API', exact: true });
  await api.click();
  const tab = page.getByRole('tab', { name: /GET 새 API 요청/ });
  await expect(tab).toHaveCount(1);
  await page.getByRole('button', { name: /GET 새 API 요청.*닫기/ }).click();
  await expect(tab).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await api.click();
  await expect(tab).toHaveCount(1);
  const url = page.getByTestId('api-url').getByRole('textbox');
  await url.focus();
  await page.keyboard.insertText('https://my-service.test/status');
  await page.getByRole('button', { name: '서버 성능 테스트', exact: true }).click();
  await page.getByRole('tab', { name: '연결', exact: true }).click();
  await api.click();
  await expect(page.getByTestId('api-server-measure')).toBeVisible();
  await tab.click();
  await expect(page.getByTestId('api-url').locator('.view-lines')).toContainText('my-service.test');
  await page.getByRole('button', { name: /GET 새 API 요청.*닫기/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('name a collection before optionally choosing its parent, close it and open it again', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-collections.html');
  const add = page.getByRole('button', { name: '컬렉션 추가' });
  await add.click();
  await page.getByRole('menuitem', { name: '새 컬렉션 만들기' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('textbox')).toBeFocused();
  await expect(dialog.getByRole('textbox')).toHaveValue('');
  await dialog.getByRole('textbox').fill('개발 API');
  await expect(dialog.locator('output')).toContainText('DachsTerm 기본 컬렉션 폴더 › 개발 API');
  expect(await page.evaluate(() => Reflect.get(window, 'pickedCollectionFolders'))).toEqual([]);
  await dialog.getByRole('button', { name: '위치 변경…' }).click();
  await expect(dialog.locator('output')).toHaveText('/team › 개발 API');
  expect(await page.evaluate(() => Reflect.get(window, 'pickedCollectionFolders'))).toEqual([
    'parent',
  ]);
  await dialog.getByRole('button', { name: '만들기', exact: true }).click();
  const row = page.getByRole('treeitem', { name: '개발 API' });
  await row.focus();
  await row.press('Shift+F10');
  await page.getByRole('menuitem', { name: '목록에서 닫기' }).click();
  await expect(row).toHaveCount(0);
  await add.click();
  await page.getByRole('menuitem', { name: '기존 컬렉션 폴더 열기' }).click();
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('title', '/team/개발 API');
});

test('the API sidebar opens a single server measurement tab without an open collection', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('tablist', { name: '사이드바 보기' })
    .getByRole('tab', { name: 'API' })
    .click();
  const sidebar = page.getByRole('tabpanel', { name: 'API', exact: true });
  const open = sidebar.getByRole('button', { name: '서버 성능 테스트' });
  await open.click();
  const panel = page.getByTestId('api-server-measure');
  await expect(panel).toBeVisible();
  const url = panel.getByRole('textbox', { name: '서버 URL', exact: true });
  await url.fill('https://my-service.test/status');
  await sidebar.getByRole('button', { name: '새 API 요청' }).click();
  await expect(panel).toBeHidden();
  await open.click();
  await expect(page.getByRole('tab', { name: '서버 성능 테스트' })).toHaveCount(1);
  await expect(url).toHaveValue('https://my-service.test/status');
  await expect(page.getByRole('dialog')).toHaveCount(0);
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

test('file a masked request from history by dragging or by choosing a folder with the keyboard', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/api-collections.html?tree&history');
  const sidebarViews = page.getByRole('group', { name: 'API 목록 보기' });
  await sidebarViews.getByRole('button', { name: '요청 기록' }).click();
  await expect(page.locator('.api-history-full')).toBeVisible();
  const history = page.locator('.api-history-full');
  await expect(history.getByRole('heading', { name: '오늘' })).toBeVisible();
  await expect(history.getByRole('heading')).toHaveCount(2);
  const search = history.getByRole('searchbox', { name: '요청 기록 검색' });
  await search.fill('204');
  await expect(history.locator('li')).toHaveCount(1);
  await expect(history.locator('li')).toContainText('/status');
  await history.getByRole('button', { name: '요청 기록 삭제' }).click();
  await expect(history.locator('li')).toHaveCount(0);
  await search.fill('');
  const entry = page.locator('.api-history li').filter({ hasText: 'example.test/order' });
  const folder = page.getByRole('treeitem', { name: 'Billing' });
  await folder.focus();
  const more = page.getByRole('button', { name: 'Billing 작업 메뉴' });
  await page.keyboard.press('Tab');
  await expect(more).toBeFocused();
  await more.press('Enter');
  await expect(page.getByRole('menuitem', { name: '새 폴더' })).toBeVisible();
  await page.keyboard.press('Escape');
  await entry.getByRole('button').first().dragTo(folder);
  await expect(page.getByRole('treeitem', { name: /POST 요청/ })).toBeFocused();
  await page.keyboard.press('F2');
  await expect(page.getByRole('dialog', { name: '이름 바꾸기' }).getByRole('textbox')).toHaveValue(
    'POST 요청',
  );
  await page.keyboard.press('Escape');
  await entry.getByRole('button', { name: '폴더에 저장' }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'API 요청 저장' });
  await dialog.getByRole('combobox', { name: '저장할 폴더' }).selectOption('billing');
  await dialog.getByRole('textbox', { name: '이름' }).fill('주문 생성');
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByRole('treeitem', { name: /주문 생성/ })).toBeVisible();
  const records = await page.evaluate(() => Reflect.get(window, 'savedApiRequests'));
  expect(records).toHaveLength(2);
  for (const item of records)
    expect(item).toEqual({
      parent: 'billing',
      document: {
        name: 'POST 요청',
        method: 'POST',
        url: 'https://example.test/order?key=***',
        settings: { origin: 'local' },
      },
    });
  await sidebarViews.getByRole('button', { name: '컬렉션' }).click();
  await expect(page.locator('.api-history-full')).toHaveCount(0);
  await page.getByRole('button', { name: '가져오기', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '가져오기' })).toBeVisible();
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

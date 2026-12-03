import { expect, test, type Page } from '@playwright/test';
import { openPreview } from './helpers';

const palette = (page: Page) => page.getByRole('dialog', { name: '명령 팔레트' });
const search = (page: Page) => palette(page).getByRole('combobox', { name: '명령 팔레트 검색' });
const selected = (page: Page) => palette(page).locator('[role="option"][aria-selected="true"]');

/** Ctrl+Shift+P; the app takes Ctrl or Command alike, so this reaches it on every system. */
const openPalette = async (page: Page) => {
  await page.keyboard.press('Control+Shift+P');
  await expect(search(page)).toBeFocused();
};

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.removeItem('dachsterm.palette.recent'));
});

test('palette and tools menu rows keep the 28px height of the other menus', async ({ page }) => {
  const heights = (selector: string) =>
    page
      .locator(selector)
      .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
  await page.locator('.toolbar-menu summary').first().click();
  const tools = await heights('.toolbar-menu-items button');
  expect(tools.length).toBeGreaterThan(0);
  for (const height of tools) expect(height).toBe(28);
  await page.keyboard.press('Escape');
  await openPalette(page);
  const options = await heights('.palette-option');
  expect(options.length).toBeGreaterThan(0);
  // A shortcut key on its baseline adds half a pixel.
  for (const height of options) expect(height).toBeLessThanOrEqual(28.5);
});

test('opens over the terminal, finds by every word and gives focus back', async ({ page }) => {
  await openPreview(page);
  const terminal = page.locator('.pane-cell.focused .xterm-helper-textarea');
  await terminal.focus();
  await openPalette(page);
  // Each heading appears with its own items, the shortcut beside an action.
  await expect(palette(page).getByRole('group', { name: '도구' })).toBeVisible();
  await expect(palette(page).getByRole('group', { name: '설정' })).toBeVisible();
  await expect(palette(page).getByRole('group', { name: '게임' })).toBeVisible();
  await expect(palette(page).getByRole('option', { name: /^터널/ }).locator('kbd')).not.toBeEmpty();

  await search(page).fill('설정 git');
  await expect(palette(page).getByRole('option')).toHaveText(['설정 › Git']);
  await search(page).fill('없는 항목');
  await expect(palette(page).getByText('찾은 항목이 없습니다.')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(palette(page)).toHaveCount(0);
  await expect(terminal).toBeFocused();
});

test('moves with the arrows, runs with Enter and lists the pick as recent', async ({ page }) => {
  await openPalette(page);
  await search(page).fill('스네이크');
  await expect(selected(page)).toHaveText('스네이크');
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByRole('tab', { name: '스네이크', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  await openPalette(page);
  const recent = palette(page).getByRole('group', { name: '최근' });
  await expect(recent.getByRole('option')).toHaveText(['스네이크']);
  // The open game tab is listed as well, under its own heading.
  await expect(
    palette(page).getByRole('group', { name: '열린 탭' }).getByRole('option'),
  ).toHaveText(['스네이크']);

  await search(page).fill('터미널');
  const options = palette(page).getByRole('option');
  const first = (await options.first().textContent())!;
  const last = (await options.last().textContent())!;
  await expect(selected(page)).toHaveText(first);
  await page.keyboard.press('ArrowDown');
  await expect(selected(page)).toHaveText((await options.nth(1).textContent())!);
  await page.keyboard.press('ArrowUp');
  await expect(selected(page)).toHaveText(first);
  // Up from the first wraps to the last.
  await page.keyboard.press('ArrowUp');
  await expect(selected(page)).toHaveText(last);

  await search(page).fill('터널');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: '터널' })).toBeVisible();
});

test('shows why an item cannot run and leaves it alone', async ({ page }) => {
  await openPalette(page);
  await search(page).fill('모든 탭 하나로');
  await expect(selected(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(selected(page)).toContainText('나뉜 칸이 없습니다.');
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeVisible();
});

test('lists the folder actions, which wait for a terminal tab with files', async ({ page }) => {
  await openPalette(page);
  await search(page).fill('현재 폴더');
  for (const title of ['현재 폴더에서 터미널 열기', '현재 폴더 경로를 터미널에 넣기']) {
    const option = palette(page).getByRole('option', { name: title });
    await expect(option).toHaveAttribute('aria-disabled', 'true');
    await expect(option).toContainText('터미널 탭을 선택하세요.');
  }
  await search(page).fill('파일 이름으로 찾기');
  const find = palette(page).getByRole('option', { name: /^파일 이름으로 찾기…/ });
  await expect(find).toHaveAttribute('aria-disabled', 'true');
  await expect(find).toContainText('터미널 탭을 선택하세요.');
  await search(page).fill('파일 내용 찾기');
  const content = palette(page).getByRole('option', { name: /^파일 내용 찾기…/ });
  await expect(content).toHaveAttribute('aria-disabled', 'true');
  await expect(content).toContainText('터미널 탭을 선택하세요.');
  // The terminal preview is not a connection, so there is still no folder to act on.
  await page.keyboard.press('Escape');
  await openPreview(page);
  await openPalette(page);
  await search(page).fill('현재 폴더에서 터미널 열기');
  await expect(selected(page)).toHaveAttribute('aria-disabled', 'true');
});

test('opens a settings category and a tool from the palette', async ({ page }) => {
  await openPalette(page);
  await search(page).fill('업데이트');
  await page.getByRole('option', { name: '설정 › 업데이트' }).click();
  const settings = page.getByRole('dialog', { name: '설정' });
  await expect(settings.getByRole('tab', { name: '업데이트' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);

  await openPalette(page);
  await search(page).fill('포트 개통');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: '포트 개통', exact: true })).toBeVisible();
});

test('the start page names the palette', async ({ page }) => {
  const mac = await page.evaluate(() => /Macintosh|Mac OS X/.test(navigator.userAgent));
  await expect(page.locator('.welcome-palette-hint kbd')).toHaveText(mac ? '⌘⇧P' : 'Ctrl+Shift+P');
});

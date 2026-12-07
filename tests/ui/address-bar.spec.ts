import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/local-files';

const crumbs = (page: Page) => page.getByRole('navigation', { name: '로컬 경로' });
const input = (page: Page) => page.getByRole('combobox', { name: '로컬 경로' });
const candidates = (page: Page) =>
  page.getByRole('listbox', { name: '경로 후보' }).getByRole('option');

async function edit(page: Page) {
  await page.getByRole('button', { name: '로컬 경로 편집' }).click();
  await expect(input(page)).toBeFocused();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/ui/fixtures/local-files.html');
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u');
});

test('the folder shows as buttons that go to each folder on the way', async ({ page }) => {
  await expect(crumbs(page).getByRole('button')).toHaveText(['/', 'home', 'u', '']);
  await expect(crumbs(page).getByRole('button', { name: 'u', exact: true })).toHaveAttribute(
    'aria-current',
    'location',
  );
  await crumbs(page).getByRole('button', { name: 'home', exact: true }).click();
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home');
  await expect(page.getByText('u', { exact: true }).last()).toBeVisible();
});

test('editing selects the whole path, and Escape leaves it unchanged', async ({ page }) => {
  await edit(page);
  await expect(input(page)).toHaveValue('/home/u');
  expect(
    await input(page).evaluate((e: HTMLInputElement) => e.selectionEnd! - e.selectionStart!),
  ).toBe(7);
  await input(page).press('Escape');
  await expect(input(page)).toHaveCount(0);
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u');
  await expect(page.getByRole('button', { name: '로컬 경로 편집' })).toBeFocused();
});

test('a long last folder leaves the edit button reachable at the minimum sidebar width', async ({
  page,
}) => {
  const path = '/home/u/project/src/components/very-long-folder-name';
  await page.goto(`/tests/ui/fixtures/local-files.html?width=200&start=${path}`);
  const bar = crumbs(page);
  await expect(bar).toHaveAttribute('data-path', path);
  const editButton = bar.getByRole('button', { name: '로컬 경로 편집' });
  await expect.poll(() => bar.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await expect
    .poll(() => page.locator('.files').evaluate((e) => e.scrollWidth <= e.clientWidth))
    .toBe(true);
  await editButton.click();
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveValue(path);
});

test('candidates complete with Tab and the arrows, and Enter goes there', async ({ page }) => {
  await edit(page);
  await input(page).fill('/home/u/pr');
  await expect(candidates(page)).toHaveText(['project']);
  await input(page).press('Tab');
  await expect(input(page)).toHaveValue('/home/u/project/');
  // Folders first, then files; hidden entries stay out.
  await expect(candidates(page)).toHaveText(['reports', 'src', 'README.md']);
  await input(page).press('ArrowDown');
  await input(page).press('ArrowDown');
  await expect(candidates(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await input(page).press('Enter');
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project/src');
});

test('Tab fills what the candidates share, and hidden ones need a dot', async ({ page }) => {
  await edit(page);
  await input(page).fill('/home/u/project/re');
  await expect(candidates(page)).toHaveText(['reports', 'README.md']);
  await input(page).press('Tab');
  await expect(input(page)).toHaveValue('/home/u/project/re');
  await input(page).fill('/home/u/.c');
  await expect(candidates(page)).toHaveText(['.config']);
});

test('Hangul typed in NFC finds an NFD name', async ({ page }) => {
  await edit(page);
  await input(page).fill('/home/u/한글');
  await expect(candidates(page)).toHaveCount(1);
  await input(page).press('Tab');
  await input(page).press('Enter');
  await expect(crumbs(page)).toHaveAttribute('data-path', `/home/u/${'한글폴더'.normalize('NFD')}`);
});

test('a file path opens its folder with the file selected and previewed', async ({ page }) => {
  await edit(page);
  await input(page).fill('"/home/u/project/README.md"');
  await input(page).press('Enter');
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project');
  await expect(page.locator('.file-row.selected')).toHaveText(/README\.md/);
  expect(await page.evaluate(() => window.__opened)).toEqual([
    ['/home/u/project/README.md', false],
  ]);
});

test('a missing path keeps the input with the reason', async ({ page }) => {
  await edit(page);
  await input(page).fill('/home/u/nothing-here');
  await input(page).press('Enter');
  await expect(page.getByRole('alert')).toHaveText('경로를 찾을 수 없습니다.');
  await expect(input(page)).toHaveValue('/home/u/nothing-here');
});

test('the home folder, relative paths and file addresses', async ({ page }) => {
  await crumbs(page).getByRole('button', { name: '/' }).click();
  await expect(crumbs(page)).toHaveAttribute('data-path', '/');
  await edit(page);
  await input(page).fill('~/project');
  await input(page).press('Enter');
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project');
  await edit(page);
  await input(page).fill('src');
  await input(page).press('Enter');
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project/src');
  await edit(page);
  await input(page).fill('file:///home/u/my%20dir');
  await input(page).press('Enter');
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/my dir');
});

test('an empty input lists the recent folders', async ({ page }) => {
  await page.evaluate(() => localStorage.removeItem('dachsterm.files.recent'));
  await page.reload();
  await crumbs(page).getByRole('button', { name: 'home' }).click();
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home');
  await edit(page);
  await input(page).fill('');
  // The folder on screen is not offered.
  await expect(candidates(page)).toHaveText(['/home/u']);
  await candidates(page).first().click();
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u');
});

test("the open workspace's named folders come before the recent ones", async ({ page }) => {
  const recent = { 'default-shell': ['/home/u/my dir', '/home/u/project'] };
  await page.evaluate((value) => {
    localStorage.setItem('dachsterm.files.recent', JSON.stringify(value));
  }, recent);
  await page.goto('/tests/ui/fixtures/local-files.html?named=/home/u/project');
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u');
  await edit(page);
  await input(page).fill('');
  // The recent project folder is the named one, so it shows once, under its name.
  await expect(candidates(page)).toHaveText(['로그 · /home/u/project', '/home/u/my dir']);
  await candidates(page).first().click();
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project');
});

test('Ctrl or Command with L edits while the file panel has focus', async ({ page }) => {
  await page.getByLabel('파일 이름 검색').focus();
  await page.keyboard.press('ControlOrMeta+KeyL');
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveValue('/home/u');
});

test('the menu copies the path as it is and quoted for a terminal', async ({ page }) => {
  await edit(page);
  await input(page).fill('/home/u/my dir');
  await input(page).press('Enter');
  await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/my dir');
  await crumbs(page).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '경로 복사' }).click();
  await crumbs(page).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '터미널용으로 복사' }).click();
  await page.getByRole('button', { name: '경로 복사' }).click();
  expect(await page.evaluate(() => window.__copied)).toEqual([
    '/home/u/my dir',
    "'/home/u/my dir'",
    '/home/u/my dir',
  ]);
});

test('a narrow bar folds the leading folders into one button', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/local-files.html?width=220');
  await edit(page);
  await input(page).fill('/home/u/project/src/components/very-long-folder-name/deeper');
  await input(page).press('Enter');
  const bar = crumbs(page);
  await expect(bar.getByRole('button', { name: 'deeper' })).toBeVisible();
  await expect(bar.getByRole('button', { name: '/' })).toHaveCount(0);
  const box = await bar.boundingBox();
  const last = await bar.getByRole('button', { name: 'deeper' }).boundingBox();
  expect(last!.x + last!.width).toBeLessThanOrEqual(box!.x + box!.width);
  await bar.getByRole('button', { name: '접힌 경로' }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem').first()).toHaveText('/');
  await menu.getByRole('menuitem', { name: 'home', exact: true }).click();
  await expect(bar).toHaveAttribute('data-path', '/home');
  await expect(bar.getByRole('button', { name: '접힌 경로' })).toHaveCount(0);
});

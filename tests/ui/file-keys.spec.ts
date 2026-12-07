import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/folder-actions';
import type {} from './fixtures/local-files';

const row = (page: Page, name: string) => page.locator(`.file-row[data-file-name="${name}"]`);
const crumbs = (page: Page) => page.getByRole('navigation', { name: '로컬 경로' });
const opened = (page: Page) => page.evaluate(() => window.__opened);
const mac = (page: Page) => page.evaluate(() => /Macintosh|Mac OS X/.test(navigator.userAgent));
/** The mouse's side buttons, which the test mouse does not have. */
const side = (page: Page, button: 3 | 4) =>
  page.locator('.file-list').evaluate((list, which) => {
    for (const type of ['mousedown', 'mouseup'])
      list.dispatchEvent(new MouseEvent(type, { button: which, bubbles: true, cancelable: true }));
  }, button);

async function local(page: Page, query = '') {
  await page.goto(`/tests/ui/fixtures/local-files.html${query}`);
  await expect(page.locator('.file-row').first()).toBeVisible();
}

test.describe('the keys of a local file list', () => {
  test.beforeEach(async ({ page }) => {
    await local(page);
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u');
  });

  test('one row is in the tab order, and the arrows move it with the selection', async ({
    page,
  }) => {
    const stops = page.locator('.file-list [tabindex="0"]');
    await expect(stops).toHaveCount(1);
    await expect(stops).toHaveAttribute('data-file-name', 'my dir');
    // Tab reaches the list once and leaves it on the next press.
    await page.getByRole('checkbox', { name: '숨김 파일 표시' }).focus();
    await page.keyboard.press('Tab');
    await expect(row(page, 'my dir')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'project')).toBeFocused();
    await expect(row(page, 'project')).toHaveClass(/selected/);
    await expect(row(page, 'my dir')).not.toHaveClass(/selected/);
    await expect(stops).toHaveAttribute('data-file-name', 'project');
    await page.keyboard.press('End');
    await expect(row(page, 'notes.txt')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(row(page, 'my dir')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('.file-list .file-row:focus')).toHaveCount(0);
    // Moving selects only: nothing was opened.
    expect(await opened(page)).toEqual([]);
  });

  test('a click gives the row the keys', async ({ page }) => {
    await row(page, 'notes.txt').click();
    await expect(row(page, 'notes.txt')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(row(page, '한글폴더'.normalize('NFD'))).toBeFocused();
    await expect(row(page, '한글폴더'.normalize('NFD'))).toHaveClass(/selected/);
  });

  test('a row is named by the whole file name, not its stem and type apart', async ({ page }) => {
    // The stem and the type are laid out apart so only the stem is cut short; read aloud, the
    // name must still be one word.
    await expect(page.getByRole('button', { name: /^notes\.txt/ })).toHaveCount(1);
  });

  test('the side arrows open a folder, go into it, and come back to close it', async ({ page }) => {
    await row(page, 'project').focus();
    await page.keyboard.press('ArrowRight');
    await expect(row(page, 'project/reports')).toBeVisible();
    await expect(row(page, 'project')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(row(page, 'project/reports')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await expect(row(page, 'project/src/main.ts')).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(row(page, 'project/src/main.ts')).toHaveCount(0);
    await expect(row(page, 'project/src')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(row(page, 'project')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(row(page, 'project/reports')).toHaveCount(0);
    await expect(page.locator('.file-list [tabindex="0"]')).toHaveCount(1);
  });

  test('Enter pins a file in a tab, and Space previews it', async ({ page }) => {
    await row(page, 'notes.txt').focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');
    expect(await opened(page)).toEqual([
      ['/home/u/notes.txt', false],
      ['/home/u/notes.txt', true],
    ]);
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u');
  });

  test('Enter goes into a folder; Alt and the arrows go up, back and forward', async ({ page }) => {
    await row(page, 'project').focus();
    await page.keyboard.press('Enter');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project');
    // The new folder's first row takes the focus, so the keys go on working.
    await expect(row(page, 'reports')).toBeFocused();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u');
    await expect(row(page, 'project')).toBeFocused();
    await expect(row(page, 'project')).toHaveClass(/selected/);
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project');
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u');
    // Back lands on the folder it came from.
    await expect(row(page, 'project')).toHaveClass(/selected/);
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u');
    await page.keyboard.press('Alt+ArrowRight');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project');
    await side(page, 3);
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u');
    await side(page, 4);
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project');
  });

  test('an empty folder keeps the keys in the panel', async ({ page }) => {
    await row(page, 'my dir').focus();
    await page.keyboard.press('Enter');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/my dir');
    await expect(page.locator('.file-list')).toBeFocused();
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u');
    await expect(row(page, 'my dir')).toBeFocused();
  });

  test('a Mac also goes up with Command+Up, back with Command+[', async ({ page }) => {
    await row(page, 'project').focus();
    await page.keyboard.press('Enter');
    await expect(row(page, 'reports')).toBeFocused();
    await page.keyboard.press('Meta+ArrowUp');
    const isMac = await mac(page);
    await expect(crumbs(page)).toHaveAttribute('data-path', isMac ? '/home/u' : '/home/u/project');
    if (!isMac) return;
    await page.keyboard.press('Meta+BracketLeft');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project');
    await page.keyboard.press('Meta+BracketRight');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u');
  });

  test('a text field keeps Alt and the arrows for its caret', async ({ page }) => {
    await row(page, 'project').focus();
    await page.keyboard.press('Enter');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project');
    const filter = page.getByRole('textbox', { name: '파일 이름 검색' });
    await filter.fill('re');
    await filter.press('Alt+ArrowLeft');
    await filter.press('Alt+ArrowUp');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project');
    // The address bar's own input too.
    await page.getByRole('button', { name: '로컬 경로 편집' }).click();
    await page.getByRole('combobox', { name: '로컬 경로' }).press('Alt+ArrowLeft');
    await page.getByRole('combobox', { name: '로컬 경로' }).press('Escape');
    await expect(crumbs(page)).toHaveAttribute('data-path', '/home/u/project');
  });

  test('letters go to the next name that starts with them', async ({ page }) => {
    await row(page, 'my dir').focus();
    await page.keyboard.press('n');
    await expect(row(page, 'notes.txt')).toBeFocused();
    await expect(row(page, 'notes.txt')).toHaveClass(/selected/);
    await page.keyboard.press('P');
    await expect(row(page, 'project')).toBeFocused();
    // A Hangul letter reaches the NFD name that starts with its syllable.
    // The test keyboard has no Hangul keys: the key a Korean layout reports, as WebKit sends it.
    const key = (init: KeyboardEventInit) =>
      page.locator(':focus').dispatchEvent('keydown', { bubbles: true, cancelable: true, ...init });
    await key({ key: 'ㅎ' });
    await expect(row(page, '한글폴더'.normalize('NFD'))).toBeFocused();
    // A key that is still being composed does not move.
    await key({ key: 'n', isComposing: true });
    await expect(row(page, '한글폴더'.normalize('NFD'))).toBeFocused();
    // Within a name, Space is a letter and does not open the folder.
    await page.keyboard.type('my ', { delay: 50 });
    await expect(row(page, 'my dir')).toBeFocused();
    await expect(row(page, 'my dir/x')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '접기: my dir' })).toHaveCount(0);
    expect(await opened(page)).toEqual([]);
  });

  test('Delete asks to delete the selection, and so does Command+Backspace on a Mac', async ({
    page,
  }) => {
    await row(page, 'notes.txt').focus();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Delete');
    const dialog = page.getByRole('dialog', { name: '삭제' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('notes.txt');
    await dialog.getByRole('button', { name: '취소' }).click();
    await expect(dialog).toHaveCount(0);
    await row(page, 'notes.txt').focus();
    await page.keyboard.press('Meta+Backspace');
    await expect(dialog).toHaveCount((await mac(page)) ? 1 : 0);
  });
});

test.describe('names and times', () => {
  const longName = 'report-2026-final-version-for-the-quarterly-review.xlsx';

  test('a long name is cut in its stem and keeps its type', async ({ page }) => {
    await local(page, '?start=/home/u/project/reports');
    const name = row(page, longName).locator('.file-name');
    await expect(name).toHaveText(longName);
    const cut = await name.evaluate((element) => {
      const stem = element.querySelector('.file-name-stem')!;
      const end = element.querySelector('.file-name-end')!.getBoundingClientRect();
      return {
        stem: stem.scrollWidth > stem.clientWidth,
        end: end.right <= element.getBoundingClientRect().right + 0.5,
      };
    });
    expect(cut).toEqual({ stem: true, end: true });
    await expect(name.locator('.file-name-end')).toHaveText('.xlsx');
    await expect(
      row(page, 'backup-of-the-whole-site-before-the-migration.tar.gz').locator('.file-name-end'),
    ).toHaveText('.tar.gz');
    // A hidden file's leading dot is part of its name.
    await page.getByRole('checkbox', { name: '숨김 파일 표시' }).check();
    await expect(
      row(page, '.env.production-settings-for-the-web-servers').locator('.file-name-end'),
    ).toHaveCount(0);
  });

  test('the tooltip has the whole name, the size and the time of the change', async ({ page }) => {
    await local(page, '?start=/home/u/project/reports');
    const title = await row(page, longName).getAttribute('title');
    // In the display language, which the fixture leaves at Korean, not the browser's.
    const when = await page.evaluate(() => new Date(2026, 2, 4, 15, 7).toLocaleString('ko'));
    expect(title).toBe(`${longName}\n2.0 KB · ${when}`);
  });

  test('a wide panel shows the time of the change in a column', async ({ page }) => {
    await local(page, '?start=/home/u/project/reports');
    const time = row(page, longName).locator('.file-row-modified');
    await expect(time).toBeHidden();
    await local(page, '?start=/home/u/project/reports&width=560');
    await expect(time).toBeVisible();
    await expect(time).toHaveText('2026-03-04 15:07');
    // One column: the times of all rows start at the same place.
    const lefts = await page
      .locator('.file-row-modified')
      .evaluateAll((all) => all.map((each) => Math.round(each.getBoundingClientRect().left)));
    expect(new Set(lefts).size).toBe(1);
    const cells = await page.locator('.files').evaluate((panel) => {
      const edge = (selector: string, side: 'left' | 'right') =>
        panel.querySelector(selector)!.getBoundingClientRect()[side];
      return [
        edge('.file-columns > :first-child', 'left') - edge('.file-name', 'left'),
        edge('.file-columns > :nth-child(2)', 'right') - edge('.file-row-size', 'right'),
        edge('.file-columns > :last-child', 'right') - edge('.file-row-modified', 'right'),
      ];
    });
    expect(cells.every((delta) => Math.abs(delta) <= 1)).toBe(true);
  });
});

test.describe('the server file panel', () => {
  test('the rename command targets the row still selected after a multi-selection', async ({
    page,
  }) => {
    await page.goto('/tests/ui/fixtures/folder-actions.html?tab=ssh');
    const file = row(page, 'notes.txt');
    await file.click();
    await row(page, 'my dir').click({ modifiers: ['ControlOrMeta'] });
    await row(page, 'my dir').click({ modifiers: ['ControlOrMeta'] });
    await expect(file).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('F2');
    await expect(page.getByRole('dialog').getByRole('textbox')).toHaveValue('notes.txt');
  });
  for (const tab of ['ssh', 'ftp'] as const) {
    test(`${tab}: all file actions fit at the minimum width`, async ({ page }) => {
      await page.setViewportSize({ width: 400, height: 640 });
      await page.goto(`/tests/ui/fixtures/folder-actions.html?tab=${tab}&width=200`);
      await expect(page.locator('.file-row').first()).toBeVisible();
      const layout = await page.locator('.files').evaluate((el) => ({
        width: el.clientWidth,
        scroll: el.scrollWidth,
        actionRows: new Set(
          [...el.querySelectorAll<HTMLButtonElement>('.file-actions button')].map(
            (button) => button.offsetTop,
          ),
        ).size,
      }));
      expect(layout).toEqual({ width: 200, scroll: 200, actionRows: 1 });
    });

    test(`${tab}: the same keys move, go in and come back`, async ({ page }) => {
      await page.goto(`/tests/ui/fixtures/folder-actions.html?tab=${tab}`);
      const files = page.getByRole('complementary', {
        name: `${tab === 'ftp' ? 'FTP' : 'SFTP'} 파일 탐색`,
      });
      const path = files.getByRole('navigation', { name: '원격 경로' });
      await expect(path).toHaveAttribute('data-path', '/home/u');
      await expect(files.locator('.file-list [tabindex="0"]')).toHaveCount(1);
      await files.locator('.file-row[data-file-name="my dir"]').focus();
      await page.keyboard.press('ArrowDown');
      await expect(files.locator('.file-row[data-file-name="project"]')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(path).toHaveAttribute('data-path', '/home/u/project');
      await page.keyboard.press('Alt+ArrowLeft');
      await expect(path).toHaveAttribute('data-path', '/home/u');
      await expect(files.locator('.file-row[data-file-name="project"]')).toBeFocused();
      await page.keyboard.press('n');
      await expect(files.locator('.file-row[data-file-name="notes.txt"]')).toBeFocused();
      await page.keyboard.press('Delete');
      await expect(page.getByRole('dialog', { name: '삭제' })).toBeVisible();
    });
  }
});

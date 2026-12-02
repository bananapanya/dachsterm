import { expect, test, type Page } from '@playwright/test';
import type { FileRead } from '../../src/features/editor/fileRead';
import type { ArchiveEntry, ArchiveListing } from '../../src/features/editor/preview/archiveModel';
import type {} from './fixtures/file-tab';

type Setup = Partial<Window['__fileTab']>;
const facts = { size: 4096, modified: 1_700_000_000 };
const archive = (format: string): FileRead => ({ ...facts, kind: 'archive', format });
const file = (name: string, size = 12): ArchiveEntry => ({
  name,
  kind: 'file',
  size,
  // 2024-02-29 12:34:56 on the packer's clock.
  modified: 1_709_210_096,
});
const listing = (entries: ArchiveEntry[], more: Partial<ArchiveListing> = {}): ArchiveListing => ({
  entries,
  truncated: false,
  localTimes: true,
  ...more,
});
const text = (
  value: string,
  more: Partial<Extract<FileRead, { kind: 'text' }>> = {},
): FileRead => ({
  size: value.length,
  modified: null,
  kind: 'text',
  text: value,
  encoding: 'utf-8',
  lossy: false,
  large: false,
  hash: 'h',
  ...more,
});
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const sample = listing([
  { name: 'docs', kind: 'directory', size: 0, modified: 1_709_210_096 },
  file('docs/readme.md', 2048),
  file('docs/한글 문서.txt'),
  file('src/main/App.java'),
  file('logo.png', 68),
  file('inner.zip', 300),
  { name: 'latest', kind: 'link', size: 0, modified: null },
  { name: '../../etc/passwd', kind: 'unsafe', size: 0, modified: null },
]);

async function open(page: Page, setup: Setup, name = 'bundle.zip') {
  await page.addInitScript(
    (value) => {
      window.__fileTab = value as typeof window.__fileTab;
    },
    { status: 'connected', calls: [], opened: [], writes: [], answers: [], ...setup },
  );
  await page.goto('/tests/ui/fixtures/file-tab.html');
  await expect(page.getByRole('tab', { name: '터미널' })).toBeVisible();
  await page.locator(`[data-file-name="${name}"]`).click();
}
const zipped = (more: Setup = {}): Setup => ({
  files: { '/bundle.zip': archive('zip') },
  archives: { '/bundle.zip': sample },
  ...more,
});
const tree = (page: Page) => page.getByRole('tree', { name: '압축 파일 항목' });
const item = (page: Page, name: string) => tree(page).getByRole('treeitem', { name });
const labels = (page: Page) => tree(page).locator('.archive-name').allTextContents();
const calls = (page: Page, command: string) =>
  page.evaluate(
    (wanted) => (window.__fileTab.archiveCalls ?? []).filter((call) => call.command === wanted),
    command,
  );

test.describe('an archive in a file tab', () => {
  test('is listed as a tree with sizes and times, without being read as a file', async ({
    page,
  }) => {
    await open(page, zipped());
    await expect(page.getByText('ZIP 압축 · 항목 8개')).toBeVisible();
    // Folders first; `docs` was listed and `src` was made from the path under it.
    await expect
      .poll(() => labels(page))
      .toEqual(['docs', 'src', 'inner.zip', 'latest', 'logo.png', '../../etc/passwd']);
    await item(page, 'docs').click();
    await expect(item(page, 'docs')).toHaveAttribute('aria-expanded', 'true');
    const readme = item(page, 'readme.md');
    await expect(readme).toHaveAttribute('aria-level', '2');
    await expect(readme.locator('.archive-size')).toHaveText('2.0 KB');
    // A ZIP keeps a clock with no zone, so the time is shown as written whatever this zone is.
    await expect(readme.locator('.archive-time')).toHaveText('2024-02-29 12:34');
    await item(page, 'docs').click();
    await expect(readme).toHaveCount(0);
    const [listed] = await calls(page, 'archive_list');
    expect(listed.args).toMatchObject({
      source: { kind: 'ssh', connectionId: 'c1' },
      path: '/bundle.zip',
    });
    expect(await calls(page, 'archive_entry_read')).toHaveLength(0);
    await expect(page.locator('.editor-host')).toHaveCount(0);
  });

  test('opens one entry in the viewer for its kind and goes back to the same list', async ({
    page,
  }) => {
    await open(
      page,
      zipped({
        entries: {
          '/bundle.zip|docs/readme.md': text('# 제목\n'),
          '/bundle.zip|logo.png': {
            size: 68,
            modified: null,
            kind: 'image',
            mime: 'image/png',
            data: png,
            hash: 'h',
          },
        },
      }),
    );
    await item(page, 'docs').click();
    await item(page, 'readme.md').click();
    const entry = page.getByLabel('압축 항목 readme.md');
    await expect(entry.getByText('압축 파일 안의 항목 · 읽기 전용')).toBeVisible();
    await expect(entry.locator('.view-lines')).toContainText('# 제목');
    await expect(entry.getByText('docs/readme.md', { exact: true })).toBeVisible();
    await expect(tree(page)).toBeHidden();
    expect((await calls(page, 'archive_entry_read'))[0].args).toMatchObject({
      path: '/bundle.zip',
      entry: 'docs/readme.md',
      options: { large: false, encoding: null },
    });
    // Read-only: typing changes nothing and the tab has nothing to save.
    await entry.locator('.view-lines').click();
    await page.keyboard.type('x');
    await expect(entry.locator('.view-lines')).not.toContainText('x#');
    await expect(page.getByLabel('파일 정보').getByText('UTF-8')).toBeVisible();
    await entry.getByRole('button', { name: '목록으로' }).click();
    // The folder that was opened is still open.
    await expect(item(page, 'readme.md')).toBeVisible();
    await expect(page.getByLabel('파일 정보')).toHaveCount(0);
    await item(page, 'logo.png').click();
    await expect(page.getByRole('img', { name: 'logo.png' })).toBeVisible();
    await expect(page.getByText('1 × 1')).toBeVisible();
  });

  test('reads a text entry again in the encoding picked from the status bar', async ({ page }) => {
    await open(
      page,
      zipped({
        entries: {
          '/bundle.zip|docs/한글 문서.txt': text('��', { lossy: true }),
          '/bundle.zip|docs/한글 문서.txt|euc-kr': text('한글 내용', { encoding: 'euc-kr' }),
        },
      }),
    );
    await item(page, 'docs').click();
    await item(page, '한글 문서.txt').click();
    // The editor has an alert region of its own, so the banner is asked for by its class.
    const banner = page.locator('.file-tab-banner[role="alert"]');
    await expect(banner).toContainText('인코딩을 바꿔 보세요');
    await page.getByLabel('파일 정보').getByRole('button', { name: 'UTF-8' }).click();
    await page.getByRole('menuitem', { name: 'CP949 / EUC-KR' }).click();
    await expect(page.locator('.view-lines')).toContainText('한글 내용');
    await expect(banner).toHaveCount(0);
  });

  test('marks entries that cannot be opened and says why instead of reading them', async ({
    page,
  }) => {
    await open(page, zipped());
    const unsafe = tree(page).locator('[data-kind="unsafe"]');
    await expect(unsafe).toContainText('../../etc/passwd');
    await expect(unsafe.locator('.archive-blocked')).toHaveText('열 수 없음');
    await unsafe.click();
    await expect(page.getByRole('status')).toContainText(
      '이름이 압축 파일 밖을 가리켜 열 수 없는 항목입니다.',
    );
    const link = item(page, 'latest');
    await expect(link.locator('.archive-blocked')).toHaveText('링크');
    await link.click();
    await expect(page.getByRole('status')).toContainText('링크 항목은 열지 않습니다.');
    expect(await calls(page, 'archive_entry_read')).toHaveLength(0);
    // Nothing to export either: only its name can be copied.
    await unsafe.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: /내보내기/ })).toBeDisabled();
    await expect(page.getByRole('menuitem', { name: '경로 복사' })).toBeEnabled();
  });

  test('does not open an archive inside the archive in place', async ({ page }) => {
    await open(
      page,
      zipped({
        entries: {
          '/bundle.zip|inner.zip': {
            size: 300,
            modified: null,
            kind: 'binary',
            format: 'ZIP 압축',
          },
        },
        exported: '/Users/me/Downloads/inner.zip',
      }),
    );
    await item(page, 'inner.zip').click();
    const entry = page.getByLabel('압축 항목 inner.zip');
    await expect(entry.getByText('바이너리 파일이라 열지 않았습니다')).toBeVisible();
    await expect(
      entry.getByText('압축 파일 안의 압축 파일은 여기서 열지 않습니다. 내보낸 뒤 여세요.'),
    ).toBeVisible();
    expect(await calls(page, 'archive_list')).toHaveLength(1);
    await entry.locator('.file-tab-notice').getByRole('button', { name: '내보내기…' }).click();
    await expect(entry.getByRole('status')).toHaveText(
      '내보냈습니다: /Users/me/Downloads/inner.zip',
    );
  });

  test('exports an entry and copies its path from the row menu', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await open(page, zipped({ exported: '/Users/me/Downloads/App.java' }));
    await item(page, 'src').click();
    await item(page, 'main').click();
    await item(page, 'App.java').click({ button: 'right' });
    const menu = page.getByRole('menu', { name: '압축 항목 메뉴' });
    await expect(menu.getByRole('menuitem')).toHaveText(['내보내기…', '경로 복사']);
    await menu.getByRole('menuitem', { name: '내보내기…' }).click();
    await expect(page.getByRole('status')).toHaveText('내보냈습니다: /Users/me/Downloads/App.java');
    expect((await calls(page, 'archive_entry_export'))[0].args).toEqual({
      source: { kind: 'ssh', connectionId: 'c1' },
      path: '/bundle.zip',
      entry: 'src/main/App.java',
    });
    // A right click reads nothing.
    expect(await calls(page, 'archive_entry_read')).toHaveLength(0);
    await item(page, 'App.java').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '경로 복사' }).click();
    await expect(page.getByRole('status')).toHaveText('압축 파일 안의 경로를 복사했습니다.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('src/main/App.java');
  });

  test('says nothing when the save dialog is closed and shows a failed export', async ({
    page,
  }) => {
    await open(page, zipped({ exported: null }));
    await item(page, 'logo.png').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '내보내기…' }).click();
    await expect.poll(async () => (await calls(page, 'archive_entry_export')).length).toBe(1);
    await expect(page.locator('.file-tab-banner')).toHaveCount(0);
    await page.evaluate(() => {
      window.__fileTab.exported = { fail: '2GiB를 넘는 항목은 내보낼 수 없습니다.' };
    });
    await item(page, 'logo.png').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '내보내기…' }).click();
    await expect(page.getByRole('alert')).toHaveText('2GiB를 넘는 항목은 내보낼 수 없습니다.');
  });

  test('moves through the rows with the keyboard', async ({ page }) => {
    await open(page, zipped({ entries: { '/bundle.zip|docs/readme.md': text('# 제목\n') } }));
    await item(page, 'docs').focus();
    await page.keyboard.press('ArrowRight');
    await expect(item(page, 'docs')).toHaveAttribute('aria-expanded', 'true');
    // Korean names come before Latin ones, as they do in a Korean file list.
    await page.keyboard.press('ArrowDown');
    await expect(item(page, '한글 문서.txt')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(item(page, 'docs')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(item(page, 'docs')).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(item(page, 'readme.md')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('압축 항목 readme.md')).toBeVisible();
  });
});

test.describe('an archive that cannot be shown whole', () => {
  test('says that an encrypted archive cannot be looked into', async ({ page }) => {
    await open(page, {
      files: { '/bundle.zip': archive('zip') },
      archives: { '/bundle.zip': { fail: '암호가 걸린 압축 파일은 볼 수 없습니다.' } },
    });
    await expect(page.getByText('압축 파일 안을 볼 수 없습니다')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveText('암호가 걸린 압축 파일은 볼 수 없습니다.');
    await expect(tree(page)).toHaveCount(0);
    await page.evaluate(() => {
      window.__fileTab.archives = {
        '/bundle.zip': { entries: [], truncated: false, localTimes: true },
      };
    });
    await page.getByRole('button', { name: '다시 시도' }).click();
    await expect(page.getByText('빈 압축 파일입니다')).toBeVisible();
  });

  test('says when the list was cut at its limit, and draws a long folder in steps', async ({
    page,
  }) => {
    const entries = Array.from({ length: 2500 }, (_, index) => file(`f${index}.txt`));
    await open(page, {
      files: { '/bundle.zip': archive('zip') },
      archives: { '/bundle.zip': listing(entries, { truncated: true }) },
    });
    await expect(page.getByText('ZIP 압축 · 항목 2,500개 (앞부분만 표시)')).toBeVisible();
    await expect(page.getByRole('status')).toContainText(
      '항목이 너무 많아 앞의 2,500개만 표시합니다.',
    );
    await expect(tree(page).getByRole('treeitem')).toHaveCount(2000);
    await page.getByRole('button', { name: '나머지 500개 중 더 보기' }).click();
    await expect(tree(page).getByRole('treeitem')).toHaveCount(2500);
  });

  test('shows how far a long listing is, stops it, and reads it again', async ({ page }) => {
    await open(
      page,
      {
        files: { '/big.tar.gz': archive('tar.gz') },
        archives: {
          '/big.tar.gz': {
            wait: listing([file('a.txt')], { localTimes: false }),
            progress: 12000,
          },
        },
      },
      'big.tar.gz',
    );
    await expect(page.getByRole('status')).toContainText(
      '압축 파일의 목록을 읽는 중… 항목 12,000개',
    );
    await page.getByRole('button', { name: '중지' }).click();
    await expect(page.getByText('목록 읽기를 중지했습니다')).toBeVisible();
    // The stop is not reported as a failure.
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await calls(page, 'archive_cancel')).toHaveLength(1);
    await page.getByRole('button', { name: '다시 읽기' }).click();
    await expect(page.getByRole('status')).toContainText('압축 파일의 목록을 읽는 중…');
    await page.evaluate(() => window.__archiveRelease?.());
    await expect(page.getByText('TAR.GZ 압축 · 항목 1개')).toBeVisible();
    await expect(item(page, 'a.txt')).toBeVisible();
  });

  test('keeps the list while the tab is open and the file is the same', async ({ page }) => {
    await open(
      page,
      {
        files: { '/big.tar.gz': archive('tar.gz') },
        archives: { '/big.tar.gz': listing([file('a.txt')], { localTimes: false }) },
      },
      'big.tar.gz',
    );
    await expect(item(page, 'a.txt')).toBeVisible();
    await page.evaluate(() => window.__fileTab.reloadFocused!());
    await expect(item(page, 'a.txt')).toBeVisible();
    await expect
      .poll(async () => (await page.evaluate(() => window.__fileTab.calls)).length)
      .toBe(2);
    // The same path, size and time: the whole file is not read through again.
    expect(await calls(page, 'archive_list')).toHaveLength(1);
    await page.evaluate(() => {
      const changed = window.__fileTab.files['/big.tar.gz'] as { size: number };
      changed.size = 8192;
    });
    await page.evaluate(() => window.__fileTab.reloadFocused!());
    await expect.poll(async () => (await calls(page, 'archive_list')).length).toBe(2);
    await expect(item(page, 'a.txt')).toBeVisible();
  });
});

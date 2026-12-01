import { expect, test, type Page } from '@playwright/test';
import type { SearchEvent } from '../../src/features/search/searchState';
import type {} from './fixtures/file-search';

const open = (page: Page, tab = 'ssh') =>
  page.goto(`/tests/ui/fixtures/file-search.html?tab=${tab}`);
const record = (page: Page) => page.evaluate(() => window.__fileSearch);
const emit = (page: Page, event: SearchEvent) =>
  page.evaluate((value) => window.__fileSearch.emit(value), event);
const row = (page: Page, name: string) => page.locator(`.file-row[data-file-name="${name}"]`);
const pane = (page: Page) => page.getByRole('region', { name: '찾기' });
const words = (page: Page) => pane(page).getByRole('searchbox', { name: '찾을 파일 이름' });
const hits = (page: Page) =>
  pane(page).getByRole('list', { name: '찾은 파일' }).getByRole('button');
const summary = (page: Page) => pane(page).locator('.search-summary');
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
const names = (...paths: string[]): SearchEvent => ({
  kind: 'names',
  hits: paths.map((path) => ({ path, rank: path.endsWith('launch.ts') ? 0 : 1 })),
});
const done = (more: Partial<Extract<SearchEvent, { kind: 'done' }>> = {}): SearchEvent => ({
  kind: 'done',
  count: 2,
  limited: false,
  skipped: 0,
  gitignore: false,
  ...more,
});

/** Opens the search tab from the folder's menu in the sidebar's file view. */
async function searchIn(page: Page, folder: string) {
  await row(page, folder).click({ button: 'right' });
  await item(page, '이 폴더에서 찾기…').click();
  await expect(page.getByRole('tab', { name: '찾기' })).toHaveAttribute('aria-selected', 'true');
}

test('a folder handed over fills the place and searches only once words are given', async ({
  page,
}) => {
  await open(page);
  await searchIn(page, 'src');
  await expect(pane(page).getByRole('navigation', { name: '찾을 폴더' })).toHaveAttribute(
    'data-path',
    '/srv/app/src',
  );
  await expect(pane(page)).toContainText('web');
  await expect(words(page)).toBeFocused();
  await page.waitForTimeout(500);
  expect((await record(page)).starts).toEqual([]);

  await words(page).fill('launch ts');
  await expect.poll(async () => (await record(page)).starts.length).toBe(1);
  expect((await record(page)).starts[0]).toMatchObject({
    source: { kind: 'ssh', connectionId: 'connection-1' },
    root: '/srv/app/src',
    query: 'launch ts',
    mode: 'name',
    options: { caseSensitive: false, includeIgnored: false, regex: false },
  });

  // Another folder handed over ends that search and keeps the words, without running them.
  await searchIn(page, 'docs');
  await expect(pane(page).getByRole('navigation', { name: '찾을 폴더' })).toHaveAttribute(
    'data-path',
    '/srv/app/docs',
  );
  await expect(words(page)).toHaveValue('launch ts');
  await expect.poll(async () => (await record(page)).cancels).toBe(1);
  expect((await record(page)).starts).toHaveLength(1);
  await expect(page.getByRole('tab', { name: '찾기' })).toHaveCount(1);
});

test('results come in as found, with a stop button, and end with the count and the limit', async ({
  page,
}) => {
  await open(page);
  await searchIn(page, 'src');
  await words(page).fill('launch');
  await words(page).press('Enter');
  await expect.poll(async () => (await record(page)).starts.length).toBeGreaterThan(0);
  await emit(page, names('/srv/app/src/deep/x/launch.ts', '/srv/app/src/launch/index.ts'));
  await emit(page, names('/srv/app/src/launch.ts'));
  await expect(hits(page)).toHaveCount(3);
  // A name holding every word comes first, the shallower one before the deeper one.
  await expect(hits(page).locator('.search-hit-name')).toHaveText([
    'launch.ts',
    'launch.ts',
    'index.ts',
  ]);
  await expect(hits(page).first()).toHaveAttribute('data-path', '/srv/app/src/launch.ts');
  await expect(hits(page).nth(1).locator('.search-hit-folder')).toHaveText('deep/x/');
  await expect(summary(page)).toHaveText('찾는 중… 3개');
  await expect(pane(page).getByRole('button', { name: '중지' })).toBeVisible();

  await emit(page, done({ count: 5000, limited: true, skipped: 1 }));
  await expect(summary(page)).toHaveText(
    '5,000개 · 상한 5,000개에서 멈췄습니다 · 읽지 못한 항목 1개 · .gitignore 미적용',
  );
  await expect(pane(page).getByRole('button', { name: '중지' })).toHaveCount(0);

  // A server's name search has no .gitignore, which the options say.
  await pane(page).getByText('옵션').click();
  await expect(pane(page).locator('.search-note')).toHaveText(
    '서버에서 이름으로 찾을 때는 .gitignore를 적용하지 않고 숨김 항목만 뺍니다.',
  );

  // The next search replaces the results; stopping keeps what came so far.
  await words(page).fill('main');
  await words(page).press('Enter');
  await expect(hits(page)).toHaveCount(0);
  await emit(page, names('/srv/app/src/main.ts'));
  await expect(hits(page)).toHaveCount(1);
  await pane(page).getByRole('button', { name: '중지' }).click();
  await expect(summary(page)).toHaveText('중지했습니다. 지금까지 1개');
  await expect.poll(async () => (await record(page)).cancels).toBe(1);
  await expect(hits(page)).toHaveCount(1);
});

test('an option chosen after a search runs it again; before one, nothing runs', async ({
  page,
}) => {
  await open(page);
  await searchIn(page, 'src');
  await pane(page).getByText('옵션').click();
  await pane(page).getByLabel('대소문자 구분').check();
  expect((await record(page)).starts).toHaveLength(0);
  await words(page).fill('Main');
  await words(page).press('Enter');
  await expect.poll(async () => (await record(page)).starts.length).toBeGreaterThan(0);
  const before = (await record(page)).starts.length;
  await pane(page).getByLabel('숨김·무시된 파일 포함').check();
  await expect.poll(async () => (await record(page)).starts.length).toBe(before + 1);
  expect((await record(page)).starts.at(-1)).toMatchObject({
    query: 'Main',
    options: { caseSensitive: true, includeIgnored: true },
  });
});

test('a found file opens beside the search: a preview on a click, pinned on a double click', async ({
  page,
}) => {
  await open(page);
  await searchIn(page, 'src');
  await words(page).fill('launch');
  await words(page).press('Enter');
  await expect.poll(async () => (await record(page)).starts.length).toBeGreaterThan(0);
  await emit(page, names('/srv/app/src/launch.ts', '/srv/app/src/main.ts'));
  await hits(page).first().click();
  const file = page.getByRole('tab', { name: 'launch.ts' });
  await expect(file).toHaveCSS('font-style', 'italic');
  await expect(pane(page)).toBeVisible();
  await expect.poll(async () => (await record(page)).reads).toEqual(['/srv/app/src/launch.ts']);
  await hits(page).nth(1).dblclick();
  await expect(page.getByRole('tab', { name: 'main.ts' })).toHaveCSS('font-style', 'normal');
  await expect(pane(page)).toBeVisible();
});

test("a found file's menu shows it in its folder, copies it and types it into the terminal", async ({
  page,
}) => {
  await open(page);
  await searchIn(page, 'docs');
  await words(page).fill('launch');
  await words(page).press('Enter');
  await expect.poll(async () => (await record(page)).starts.length).toBeGreaterThan(0);
  await emit(page, names('/srv/app/src/launch.ts'));
  await emit(page, done({ count: 1 }));

  const menuOf = async () => {
    await hits(page).first().click({ button: 'right' });
    return page.getByRole('menu', { name: '찾은 파일' });
  };
  await expect((await menuOf()).getByRole('menuitem')).toHaveText([
    '폴더에서 보기',
    '경로 복사',
    '터미널에 경로 넣기',
  ]);
  await item(page, '폴더에서 보기').click();
  await expect(
    page.locator('.workspace-sidebar').getByRole('navigation', { name: '원격 경로' }),
  ).toHaveAttribute('data-path', '/srv/app/src');
  await expect(row(page, 'launch.ts')).toHaveClass(/selected/);
  expect((await record(page)).sidebar).toBe(1);

  await menuOf();
  await item(page, '경로 복사').click();
  await menuOf();
  await item(page, '터미널에 경로 넣기').click();
  const result = await record(page);
  expect(result.copied).toEqual(['/srv/app/src/launch.ts']);
  expect(result.pasted).toEqual(['/srv/app/src/launch.ts ']);
  expect(result.shown).toEqual(['tab-1']);
});

test('choosing another folder in the search tab forgets the results', async ({ page }) => {
  await open(page);
  await searchIn(page, 'src');
  await words(page).fill('launch');
  await words(page).press('Enter');
  await expect.poll(async () => (await record(page)).starts.length).toBeGreaterThan(0);
  await emit(page, names('/srv/app/src/launch.ts'));
  await expect(hits(page)).toHaveCount(1);
  await pane(page).getByRole('button', { name: 'app ›' }).click();
  await expect(pane(page).getByRole('navigation', { name: '찾을 폴더' })).toHaveAttribute(
    'data-path',
    '/srv/app',
  );
  await expect(hits(page)).toHaveCount(0);
  await expect(summary(page)).toHaveCount(0);
  await expect.poll(async () => (await record(page)).cancels).toBe(1);
  // Closing the tab ends nothing more: no search is running.
  await page.getByRole('button', { name: '찾기 탭 닫기' }).click();
  await expect(pane(page)).toHaveCount(0);
});

test('a local shell applies .gitignore, and WSL is searched as a server is', async ({ page }) => {
  await open(page, 'local');
  await searchIn(page, 'src');
  await expect(pane(page)).toContainText('zsh');
  await pane(page).getByText('옵션').click();
  await expect(pane(page).locator('.search-note')).toHaveCount(0);
  await words(page).fill('launch');
  await words(page).press('Enter');
  await expect.poll(async () => (await record(page)).starts.length).toBeGreaterThan(0);
  expect((await record(page)).starts[0]).toMatchObject({
    source: { kind: 'local', targetId: 'default-shell' },
  });
  await emit(page, names('/srv/app/src/launch.ts'));
  await emit(page, done({ count: 1, gitignore: true }));
  await expect(summary(page)).toHaveText('1개');

  await open(page, 'wsl');
  await searchIn(page, 'src');
  await pane(page).getByText('옵션').click();
  await expect(pane(page).locator('.search-note')).toHaveText(/^WSL에서 /);
});

test('a failed search says why', async ({ page }) => {
  await open(page);
  await searchIn(page, 'src');
  await words(page).fill('launch');
  await words(page).press('Enter');
  await expect.poll(async () => (await record(page)).starts.length).toBeGreaterThan(0);
  await emit(page, {
    kind: 'failed',
    message:
      '이 서버의 find는 이름 찾기에 필요한 -print0이나 -ipath를 지원하지 않아 찾을 수 없습니다.',
  });
  await expect(pane(page).getByRole('alert')).toHaveText(/-print0/);
});

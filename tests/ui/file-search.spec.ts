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
  lines: 0,
  limited: false,
  skipped: 0,
  gitignore: false,
  ...more,
});

const contentWords = (page: Page) => pane(page).getByRole('searchbox', { name: '찾을 내용' });
const modeButton = (page: Page, name: string) =>
  pane(page).getByRole('group', { name: '찾는 방식' }).getByRole('button', { name });
const found = (page: Page) => pane(page).getByRole('list', { name: '찾은 내용' });
const foundLine = (page: Page, line: number) =>
  found(page).locator(`.search-line[data-line="${line}"]`);
const matches = (...files: { path: string; lines: number[] }[]): SearchEvent => ({
  kind: 'matches',
  files: files.map(({ path, lines }) => ({
    path,
    lines: lines.map((line) => ({ line, text: `  줄 ${line} 내용` })),
  })),
});
/** A line of the editor in a file tab. Monaco draws spaces as no-break spaces. */
const editorLine = (page: Page, line: number) =>
  page.locator('.view-line').filter({ hasText: new RegExp(`^줄\\s${line}$`) });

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
  // eslint-disable-next-line no-restricted-properties -- checks that nothing happens, which no condition can wait for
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
  await pane(page)
    .getByRole('navigation', { name: '찾을 폴더' })
    .getByRole('button', { name: 'app', exact: true })
    .click();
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

test('the content mode searches inside files and shows their lines under each file', async ({
  page,
}) => {
  await open(page);
  await searchIn(page, 'src');
  await expect(modeButton(page, '이름')).toHaveAttribute('aria-pressed', 'true');
  await modeButton(page, '내용').click();
  await expect(modeButton(page, '내용')).toHaveAttribute('aria-pressed', 'true');
  expect((await record(page)).starts).toHaveLength(0);
  await contentWords(page).fill('needle');
  await expect.poll(async () => (await record(page)).starts.length).toBe(1);
  expect((await record(page)).starts[0]).toMatchObject({
    root: '/srv/app/src',
    query: 'needle',
    mode: 'content',
    options: { caseSensitive: false, includeIgnored: false, regex: false },
  });
  await emit(page, { kind: 'tool', tool: 'grep' });
  await emit(
    page,
    matches(
      { path: '/srv/app/src/a/long.ts', lines: [250] },
      { path: '/srv/app/src/main.ts', lines: [4, 12] },
    ),
  );
  // Files come in the order names do, each with its count and then its lines.
  const heads = found(page).locator('.search-file > .search-hit');
  await expect(heads.locator('.search-hit-name')).toHaveText(['main.ts', 'long.ts']);
  await expect(heads.nth(1).locator('.search-hit-folder')).toHaveText('a/');
  await expect(heads.locator('.search-line-count')).toHaveText(['2', '1']);
  await expect(found(page).locator('.search-line')).toHaveText([
    '4줄 4 내용',
    '12줄 12 내용',
    '250줄 250 내용',
  ]);
  await expect(summary(page)).toHaveText('찾는 중… 파일 2개');
  await emit(page, done({ count: 2, lines: 3 }));
  await expect(summary(page)).toHaveText('파일 2개 · 줄 3개 · rg가 없어 .gitignore 미적용');
  await pane(page).getByText('옵션').click();
  await expect(pane(page).locator('.search-note')).toHaveText(
    '이 서버에는 rg가 없어 .gitignore를 적용하지 않습니다.',
  );
  await expect(pane(page).getByLabel('정규식')).not.toBeChecked();

  // A found line's menu is the file's.
  await foundLine(page, 12).click({ button: 'right' });
  await expect(page.getByRole('menu', { name: '찾은 파일' }).getByRole('menuitem')).toHaveText([
    '폴더에서 보기',
    '경로 복사',
    '터미널에 경로 넣기',
  ]);
});

test('a found line opens its file at that line: a preview on a click, pinned on a double click', async ({
  page,
}) => {
  await open(page);
  await searchIn(page, 'src');
  await modeButton(page, '내용').click();
  await contentWords(page).fill('줄');
  await expect.poll(async () => (await record(page)).starts.length).toBe(1);
  await emit(page, matches({ path: '/srv/app/src/long.ts', lines: [10, 250] }));
  await foundLine(page, 250).click();
  const file = page.getByRole('tab', { name: 'long.ts' });
  await expect(file).toHaveCSS('font-style', 'italic');
  await expect(editorLine(page, 250)).toBeVisible();
  await expect(editorLine(page, 1)).toHaveCount(0);
  await expect(pane(page)).toBeVisible();
  // The same file, already open, goes to the other line.
  await foundLine(page, 10).dblclick();
  await expect(file).toHaveCSS('font-style', 'normal');
  await expect(editorLine(page, 10)).toBeVisible();
  expect((await record(page)).opened).toEqual([
    { path: '/srv/app/src/long.ts', pinned: false, line: 250 },
    { path: '/srv/app/src/long.ts', pinned: false, line: 10 },
    { path: '/srv/app/src/long.ts', pinned: false, line: 10 },
    { path: '/srv/app/src/long.ts', pinned: true, line: 10 },
  ]);
  expect((await record(page)).reads).toEqual(['/srv/app/src/long.ts']);
  // The file's own row opens it where it was.
  await found(page).locator('.search-file > .search-hit').first().click();
  expect((await record(page)).opened.at(-1)).toEqual({
    path: '/srv/app/src/long.ts',
    pinned: false,
    line: null,
  });

  // Markdown opens rendered, which has no lines: a line asked for turns it to its source.
  await emit(page, matches({ path: '/srv/app/src/long.md', lines: [200] }));
  await found(page).locator('.search-hit[data-path="/srv/app/src/long.md"]').click();
  const views = page.getByRole('group', { name: '보기 방식' });
  await expect(views.getByRole('button', { name: '미리보기' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await foundLine(page, 200).click();
  await expect(views.getByRole('button', { name: '원문' })).toHaveAttribute('aria-pressed', 'true');
  await expect(editorLine(page, 200)).toBeVisible();
});

test('switching the mode or the regex after a search runs it again, and a bad regex says so', async ({
  page,
}) => {
  await open(page);
  await searchIn(page, 'src');
  await words(page).fill('Main(');
  await words(page).press('Enter');
  await expect.poll(async () => (await record(page)).starts.length).toBeGreaterThan(0);
  const before = (await record(page)).starts.length;
  await modeButton(page, '내용').click();
  await expect.poll(async () => (await record(page)).starts.length).toBe(before + 1);
  expect((await record(page)).starts.at(-1)).toMatchObject({ mode: 'content', query: 'Main(' });
  await expect(contentWords(page)).toHaveValue('Main(');
  await pane(page).getByText('옵션').click();
  await pane(page).getByLabel('정규식').check();
  await expect.poll(async () => (await record(page)).starts.length).toBe(before + 2);
  expect((await record(page)).starts.at(-1)).toMatchObject({
    mode: 'content',
    options: { regex: true },
  });
  await expect(contentWords(page)).toHaveAttribute('placeholder', '파일 안에서 찾을 정규식');
  await emit(page, { kind: 'failed', message: '정규식이 올바르지 않습니다.' });
  await expect(pane(page).getByRole('alert')).toHaveText('정규식이 올바르지 않습니다.');
  await modeButton(page, '이름').click();
  await expect.poll(async () => (await record(page)).starts.length).toBe(before + 3);
  expect((await record(page)).starts.at(-1)).toMatchObject({ mode: 'name' });
  await expect(pane(page).getByLabel('정규식')).toHaveCount(0);
});

test('a content search says when it stopped at a limit, and what it found when stopped', async ({
  page,
}) => {
  await open(page);
  await searchIn(page, 'src');
  await modeButton(page, '내용').click();
  await contentWords(page).fill('needle');
  await expect.poll(async () => (await record(page)).starts.length).toBe(1);
  await emit(page, { kind: 'tool', tool: 'rg' });
  await emit(page, matches({ path: '/srv/app/src/main.ts', lines: [1, 2] }));
  await emit(page, done({ count: 500, lines: 5000, limited: true, gitignore: true }));
  await expect(summary(page)).toHaveText(
    '파일 500개 · 줄 5,000개 · 상한(파일 500개·줄 5,000개)에서 멈췄습니다',
  );
  // With rg the server applies .gitignore, so there is nothing to point out.
  await pane(page).getByText('옵션').click();
  await expect(pane(page).locator('.search-note')).toHaveCount(0);

  await contentWords(page).fill('other');
  await contentWords(page).press('Enter');
  await emit(page, matches({ path: '/srv/app/src/main.ts', lines: [3] }));
  await pane(page).getByRole('button', { name: '중지' }).click();
  await expect(summary(page)).toHaveText('중지했습니다. 지금까지 파일 1개');
  await expect(found(page).locator('.search-line')).toHaveCount(1);
});

test('words handed over with the folder are searched at once, again for each hand-over', async ({
  page,
}) => {
  await open(page);
  await expect(row(page, 'src')).toBeVisible();
  const handOver = (query: string) =>
    page.evaluate(
      (query) =>
        window.__fileSearch.send({
          kind: 'fileSearch',
          source: { kind: 'ssh', connectionId: 'connection-1' },
          root: '/srv/app/src',
          mode: 'content',
          query,
        }),
      query,
    );
  const last = async () => (await record(page)).starts.at(-1);
  await handOver('needle');
  await expect(contentWords(page)).toHaveValue('needle');
  await expect.poll(last).toMatchObject({ mode: 'content', query: 'needle', root: '/srv/app/src' });
  await handOver('thread');
  await expect(contentWords(page)).toHaveValue('thread');
  await expect.poll(last).toMatchObject({ query: 'thread' });
});

test('a content search handed over opens in that mode and waits for the words', async ({
  page,
}) => {
  await open(page);
  const handOver = (mode: 'name' | 'content') =>
    page.evaluate(
      (mode) =>
        window.__fileSearch.send({
          kind: 'fileSearch',
          source: { kind: 'ssh', connectionId: 'connection-1' },
          root: '/srv/app/src',
          mode,
        }),
      mode,
    );
  // The page has started once the sidebar lists the folder.
  await expect(row(page, 'src')).toBeVisible();
  await handOver('content');
  await expect(page.getByRole('tab', { name: '찾기' })).toHaveAttribute('aria-selected', 'true');
  await expect(modeButton(page, '내용')).toHaveAttribute('aria-pressed', 'true');
  await expect(contentWords(page)).toBeFocused();
  // eslint-disable-next-line no-restricted-properties -- checks that nothing happens, which no condition can wait for
  await page.waitForTimeout(500);
  expect((await record(page)).starts).toEqual([]);
  await contentWords(page).fill('needle');
  await expect.poll(async () => (await record(page)).starts.length).toBe(1);
  expect((await record(page)).starts[0]).toMatchObject({ mode: 'content', query: 'needle' });
  await emit(page, matches({ path: '/srv/app/src/main.ts', lines: [1] }));
  await expect(found(page)).toBeVisible();

  // Handed over again by name: the tab starts afresh in that mode, keeping the words.
  await handOver('name');
  await expect(modeButton(page, '이름')).toHaveAttribute('aria-pressed', 'true');
  await expect(words(page)).toHaveValue('needle');
  await expect(found(page)).toHaveCount(0);
  await expect.poll(async () => (await record(page)).cancels).toBe(1);
  expect((await record(page)).starts).toHaveLength(1);
  expect((await record(page)).failures).toEqual([]);
});

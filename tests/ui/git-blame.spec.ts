import { expect, test, type Page } from '@playwright/test';
import type { FileRead } from '../../src/features/editor/fileRead';
import type { CommitDetail } from '../../src/features/git/commitGraphModel';
import type { GitFileDiff } from '../../src/features/editor/gitFileDiff';
import type {} from './fixtures/file-tab';

// Line authors in a file tab (GV.3), on the real file tab with `git_blame` answered by the fixture.

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const ZERO = '0'.repeat(40);
const now = Math.floor(Date.now() / 1000);

const text = (value: string): FileRead => ({
  size: value.length,
  modified: 1_700_000_000,
  kind: 'text',
  text: value,
  encoding: 'utf-8',
  lossy: false,
  large: false,
  hash: 'h'.repeat(64),
});

const porcelain = [
  `${A} 1 1 1`,
  'author 홍길동 🐶',
  `author-time ${now - 3 * 24 * 3600}`,
  'summary 첫 커밋',
  'boundary',
  'filename a.txt',
  '\tone',
  `${B} 2 2 1`,
  'author Bob',
  `author-time ${now - 2 * 3600}`,
  'summary 두 번째',
  'filename a.txt',
  '\ttwo',
  `${ZERO} 3 3 1`,
  'author Not Committed Yet',
  `author-time ${now}`,
  'summary Version of a.txt from a.txt',
  'filename a.txt',
  '\tthree',
  '',
].join('\n');

const detail: CommitDetail = {
  hash: A,
  parents: [],
  author: '홍길동 🐶',
  time: now - 3 * 24 * 3600,
  message: '첫 커밋\n\n본문 줄',
  files: [
    {
      path: 'a.txt',
      oldPath: null,
      change: 'added',
      added: 3,
      removed: 0,
      binary: false,
      readable: true,
    },
  ],
  truncated: false,
};

const commitDiff: GitFileDiff = {
  original: { kind: 'absent' },
  modified: { kind: 'text', text: 'one\n', encoding: 'utf-8', lossy: false, hash: 'x' },
};

async function open(page: Page, blame: Window['__fileTab']['blames'], shown = false) {
  await page.addInitScript(
    ({ value, shown }) => {
      window.__fileTab = value as typeof window.__fileTab;
      if (shown) localStorage.setItem('dachsterm.gitBlame.shown', 'on');
    },
    {
      value: {
        files: { '/a.txt': text('one\ntwo\nthree') },
        status: 'connected',
        calls: [],
        opened: [],
        writes: [],
        answers: [],
        blames: blame,
        details: { [A]: detail },
        diffs: { 'commit:a.txt': commitDiff },
        diffCalls: [],
      } satisfies Window['__fileTab'],
      shown,
    },
  );
  await page.goto('/tests/ui/fixtures/file-tab.html');
  await page.locator('[data-file-name="a.txt"]').click();
  await expect(page.locator('.editor-host .view-lines').first()).toContainText('one');
}

const blamed = { '/a.txt': { kind: 'blame' as const, root: '/srv/app', porcelain } };
const note = (page: Page) => page.locator('.editor-end-note');
const status = (page: Page) => page.getByLabel(/^줄별 작성자: /);
const calls = (page: Page) =>
  page.evaluate(() => (window.__fileTab.blameCalls ?? []).map((call) => call.command));
const editorText = (page: Page) => page.locator('.editor-host .view-lines').first();

const firstLine = (page: Page) => editorText(page).getByText('one', { exact: true });

async function menu(page: Page, item: string) {
  await editorText(page).locator('.view-line').first().click({ button: 'right' });
  const entry = page.getByRole('menuitem', { name: item });
  await expect(entry).toBeVisible();
  // The editor's menu takes a click only 100ms after it is drawn, against accidental clicks.
  // eslint-disable-next-line no-restricted-properties -- the editor menu ignores clicks for 100ms after it opens
  await page.waitForTimeout(200);
  await entry.click();
}

test('line authors stay off until the menu turns them on, and follow the cursor', async ({
  page,
}) => {
  await open(page, blamed);
  await expect(note(page)).toHaveCount(0);
  expect(await calls(page)).toEqual([]);

  await menu(page, '줄별 작성자 보기');
  await expect(note(page)).toHaveText('홍길동 🐶, 3일 전 · 첫 커밋');
  await expect(status(page)).toHaveText('홍길동 🐶, 3일 전 · 첫 커밋');
  await firstLine(page).click();
  const args = await page.evaluate(() => window.__fileTab.blameCalls![0].args);
  expect(args).toMatchObject({ path: '/a.txt', encoding: 'utf-8', source: { kind: 'ssh' } });

  await page.keyboard.press('ArrowDown');
  await expect(note(page)).toHaveText('Bob, 2시간 전 · 두 번째');
  await page.keyboard.press('ArrowDown');
  await expect(note(page)).toHaveText('아직 커밋되지 않음');
  await expect(status(page)).toHaveText('아직 커밋되지 않음');

  // Typing is followed in the editor: the line is not committed as it reads now, and Git is not
  // asked again. Enter at the start of a line keeps that line's author below the new one.
  // Ctrl+Home is not the start of the text on a Mac: click the first line and go to its start.
  await firstLine(page).click();
  await page.keyboard.press('Home');
  await page.keyboard.type('x');
  await expect(note(page)).toHaveText('아직 커밋되지 않음');
  await page.keyboard.press('Backspace');
  await expect(note(page)).toHaveText('홍길동 🐶, 3일 전 · 첫 커밋');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(note(page)).toHaveText('Bob, 2시간 전 · 두 번째');
  await page.keyboard.press('ArrowUp');
  await expect(note(page)).toHaveText('아직 커밋되지 않음');
  expect(await calls(page)).toEqual(['git_blame']);

  await menu(page, '줄별 작성자 숨기기');
  await expect(note(page)).toHaveCount(0);
  await expect(status(page)).toHaveCount(0);
});

test('the note opens its commit, and a file there opens as a diff tab', async ({ page }) => {
  await open(page, blamed, true);
  await expect(note(page)).toHaveText('홍길동 🐶, 3일 전 · 첫 커밋');
  await note(page).click();
  const card = page.getByRole('dialog', { name: '줄을 쓴 커밋' });
  await expect(card).toContainText('본문 줄');
  await expect(card).toContainText(A.slice(0, 7));
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  // The status bar opens the same card, and a file in it opens the commit's diff.
  await status(page).click();
  await card.getByText('a.txt').click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('tab', { name: `a.txt (${A.slice(0, 7)})` })).toBeVisible();
  const diff = await page.evaluate(() => window.__fileTab.diffCalls![0]);
  expect(diff).toMatchObject({ folder: '/srv/app', path: 'a.txt', compare: { kind: 'commit' } });
});

test('a file outside a repository says why it has no authors', async ({ page }) => {
  await open(page, { '/a.txt': { kind: 'outside' } }, true);
  await expect(status(page)).toHaveText('Git 저장소 밖 파일');
  await expect(note(page)).toHaveCount(0);
});

test('saving reads the authors again, and turning them off stops a read', async ({ page }) => {
  await open(page, blamed, true);
  await expect(note(page)).toHaveText('홍길동 🐶, 3일 전 · 첫 커밋');
  await firstLine(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await page.keyboard.press('Control+s');
  await expect.poll(() => calls(page)).toEqual(['git_blame', 'git_blame']);

  await page.evaluate(() => (window.__fileTab.blames!['/a.txt'] = { wait: true }));
  await page.keyboard.press('Control+s');
  await page.keyboard.type('?');
  await page.keyboard.press('Control+s');
  await expect.poll(() => calls(page)).toEqual(['git_blame', 'git_blame', 'git_blame']);
  // What was read before stays while the saved file is read again.
  await expect(note(page)).toHaveText('아직 커밋되지 않음');
  await menu(page, '줄별 작성자 숨기기');
  await expect
    .poll(() => calls(page))
    .toEqual(['git_blame', 'git_blame', 'git_blame', 'git_blame_cancel']);
});

test('the note steps aside while Korean is composed on its line', async ({ page }) => {
  await open(page, blamed, true);
  await expect(note(page)).toHaveText('홍길동 🐶, 3일 전 · 첫 커밋');
  await firstLine(page).click();
  await page.keyboard.press('End');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 });
  await expect(note(page)).toHaveCount(0);
  await cdp.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '한' });
  await expect(editorText(page)).toContainText('one한');
  await expect(note(page)).toHaveText('아직 커밋되지 않음');
});

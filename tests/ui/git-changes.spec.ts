import { expect, test, type Page } from '@playwright/test';
import type { FileRead } from '../../src/features/editor/fileRead';
import type { GitFileDiff } from '../../src/features/editor/gitFileDiff';
import type {} from './fixtures/file-tab';

// Change marks in a file tab (GV.2), on the real file tab with Git answered by the fixture: the
// index holds `a..e`, the saved file changed `b` and added `f`.

const INDEX = 'a\nb\nc\nd\ne\n';
const DISK = 'a\nB\nc\nd\ne\nf\n';

const text = (value: string, hash = 'disk-1'): FileRead => ({
  size: value.length,
  modified: 1_700_000_000,
  kind: 'text',
  text: value,
  encoding: 'utf-8',
  lossy: false,
  large: false,
  hash,
});

const sides = (index: string, disk: string, hash = 'disk-1'): GitFileDiff => ({
  original: { kind: 'text', text: index, encoding: 'utf-8', lossy: false, hash: 'index-1' },
  modified: { kind: 'text', text: disk, encoding: 'utf-8', lossy: false, hash },
});

type Setup = Partial<Window['__fileTab']> & { blameShown?: boolean; marksOff?: boolean };

async function open(page: Page, setup: Setup = {}) {
  const { blameShown, marksOff, ...rest } = setup;
  await page.addInitScript(
    ({ value, blameShown, marksOff }) => {
      window.__fileTab = value as typeof window.__fileTab;
      if (blameShown) localStorage.setItem('dachsterm.gitBlame.shown', 'on');
      if (marksOff) localStorage.setItem('dachsterm.gitChanges.shown', 'off');
    },
    {
      value: {
        files: { '/a.txt': text(DISK) },
        status: 'connected',
        calls: [],
        opened: [],
        writes: [],
        answers: [],
        places: { '/a.txt': { kind: 'repo', root: '/srv/app', path: 'a.txt' } },
        diffs: { 'indexWorktree:a.txt': sides(INDEX, DISK) },
        diffCalls: [],
        applies: [],
        ...rest,
      } satisfies Window['__fileTab'],
      blameShown,
      marksOff,
    },
  );
  await page.goto('/tests/ui/fixtures/file-tab.html');
  await page.locator('[data-file-name="a.txt"]').click();
  await expect(editorText(page)).toContainText('B');
}

const editorText = (page: Page) => page.locator('.editor-host .view-lines').first();
const marks = (page: Page, kind: string) => page.locator(`.editor-host .editor-change-${kind}`);
const peek = (page: Page) => page.getByRole('region', { name: '변경 미리보기' });
const line = (page: Page, value: string) => editorText(page).getByText(value, { exact: true });
const gitCalls = (page: Page) =>
  page.evaluate(() => ({
    places: window.__fileTab.placeCalls?.length ?? 0,
    diffs: window.__fileTab.diffCalls?.length ?? 0,
  }));

/** Presses the start of a mark, where Monaco's folding control does not take the press. */
const pressMark = (page: Page, kind: string, index = 0) =>
  marks(page, kind)
    .nth(index)
    .click({ position: { x: 1, y: 4 } });

async function menu(page: Page, item: string) {
  await editorText(page).locator('.view-line').first().click({ button: 'right' });
  const entry = page.getByRole('menuitem', { name: item });
  await expect(entry).toBeVisible();
  // The editor's menu takes a click only 100ms after it is drawn, against accidental clicks.
  // eslint-disable-next-line no-restricted-properties -- the editor menu ignores clicks for 100ms after it opens
  await page.waitForTimeout(200);
  await entry.click();
}

test('marks show the changes against the index and follow typing without Git', async ({ page }) => {
  await open(page);
  await expect(marks(page, 'modified')).toHaveCount(1);
  await expect(marks(page, 'added')).toHaveCount(1);
  await expect(marks(page, 'deleted')).toHaveCount(0);
  expect(await gitCalls(page)).toEqual({ places: 1, diffs: 1 });
  const diff = await page.evaluate(() => window.__fileTab.diffCalls![0]);
  expect(diff).toMatchObject({
    folder: '/srv/app',
    path: 'a.txt',
    compare: { kind: 'indexWorktree', deleted: false },
  });

  // Typing on line 1 joins it to the change below; undoing it gives the marks back.
  await line(page, 'a').click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect(marks(page, 'modified')).toHaveCount(2);
  await page.keyboard.press('Backspace');
  await expect(marks(page, 'modified')).toHaveCount(1);

  // Removing line `d` marks where it was: the edge under line `c`.
  await line(page, 'd').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Delete');
  await expect(marks(page, 'deleted')).toHaveCount(1);
  expect(await gitCalls(page)).toEqual({ places: 1, diffs: 1 });
});

test('a mark opens its change between the lines, and stage sends its lines', async ({ page }) => {
  await open(page);
  await pressMark(page, 'modified');
  await expect(peek(page)).toContainText('변경 1/2 · 바뀐 줄');
  await expect(peek(page).locator('[data-side="removed"]')).toHaveText(['-b']);
  await expect(peek(page).locator('[data-side="added"]')).toHaveText(['+B']);
  // The preview is not part of the text.
  await expect(editorText(page)).not.toContainText('-b');

  // Its own buttons move to the next change and back.
  await peek(page).getByRole('button', { name: '다음 변경' }).click();
  await expect(peek(page)).toContainText('변경 2/2 · 추가된 줄');
  await peek(page).getByRole('button', { name: '이전 변경' }).click();
  await expect(peek(page)).toContainText('변경 1/2');

  await peek(page).getByRole('button', { name: '이 변경 stage' }).click();
  await expect(peek(page)).toHaveCount(0);
  const apply = await page.evaluate(() => window.__fileTab.applies![0]);
  expect(apply).toMatchObject({
    root: '/srv/app',
    action: {
      kind: 'lines',
      path: 'a.txt',
      oldPath: null,
      op: 'stage',
      untracked: false,
      old: [[2, 2]],
      new: [[2, 2]],
      seen: { original: 'index-1', modified: 'disk-1' },
    },
  });
  // The stage tells the tab, which reads the index's copy again.
  await expect.poll(async () => (await gitCalls(page)).diffs).toBe(2);
});

test('a failed stage says why in the preview', async ({ page }) => {
  await open(page, {
    applyAnswers: [{ kind: 'failed', commands: [], reason: 'changed', detail: '' }],
  });
  await pressMark(page, 'added');
  await peek(page).getByRole('button', { name: '이 변경 stage' }).click();
  await expect(peek(page).getByRole('alert')).toContainText('diff를 연 뒤에 파일이 바뀌었습니다');
});

test('discarding asks first, then the tab reads the file again', async ({ page }) => {
  await open(page);
  await pressMark(page, 'added');
  await peek(page).getByRole('button', { name: '이 변경 되돌리기…' }).click();
  const dialog = page.getByRole('dialog', { name: '작업 트리의 변경 되돌리기' });
  await expect(dialog.getByRole('button', { name: '취소' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.__fileTab.applies!.length)).toBe(0);

  await peek(page).getByRole('button', { name: '이 변경 되돌리기…' }).click();
  // What the file holds once Git has put line 6 back as the index has it.
  const after = 'a\nB\nc\nd\ne\n';
  await page.evaluate(
    ({ file, diff }) => {
      window.__fileTab.files['/a.txt'] = file;
      window.__fileTab.diffs!['indexWorktree:a.txt'] = diff;
    },
    { file: text(after, 'disk-2'), diff: sides(INDEX, after, 'disk-2') },
  );
  const reads = await page.evaluate(() => window.__fileTab.calls.length);
  await dialog.getByRole('button', { name: '되돌리기', exact: true }).click();
  const apply = await page.evaluate(() => window.__fileTab.applies![0]);
  expect(apply).toMatchObject({ action: { op: 'discard', old: [], new: [[6, 6]] } });
  await expect.poll(() => page.evaluate(() => window.__fileTab.calls.length)).toBe(reads + 1);
  await expect(editorText(page)).not.toContainText('f');
  await expect(marks(page, 'added')).toHaveCount(0);
  await expect(marks(page, 'modified')).toHaveCount(1);
});

test('unsaved edits stop stage and discard until the file is saved', async ({ page }) => {
  await open(page);
  await line(page, 'B').click();
  await page.keyboard.press('End');
  await page.keyboard.type('x');
  await pressMark(page, 'modified');
  await expect(peek(page).getByRole('alert')).toHaveText(
    '저장하지 않은 수정이 있습니다. 저장한 뒤 다시 하세요.',
  );
  await expect(peek(page).getByRole('button', { name: '이 변경 stage' })).toBeDisabled();
  await expect(peek(page).getByRole('button', { name: '이 변경 되돌리기…' })).toBeDisabled();
  await expect(peek(page).locator('[data-side="added"]')).toHaveText(['+Bx']);

  // Saving reads Git's copy again, and the change can be staged.
  await page.evaluate(({ diff }) => (window.__fileTab.diffs!['indexWorktree:a.txt'] = diff), {
    diff: sides(INDEX, 'a\nBx\nc\nd\ne\nf\n', 'saved-1'),
  });
  await page.keyboard.press('Control+s');
  await expect.poll(async () => (await gitCalls(page)).diffs).toBe(2);
  await pressMark(page, 'modified');
  await expect(peek(page).getByRole('button', { name: '이 변경 stage' })).toBeEnabled();
  await peek(page).getByRole('button', { name: '이 변경 stage' }).click();
  const apply = await page.evaluate(() => window.__fileTab.applies![0]);
  expect(apply).toMatchObject({ action: { seen: { modified: 'saved-1' } } });
});

test('Alt+F5 and Shift+Alt+F5 open the next and previous change', async ({ page }) => {
  await open(page);
  await line(page, 'a').click();
  await page.keyboard.press('Alt+F5');
  await expect(peek(page)).toContainText('변경 1/2');
  await expect(peek(page)).toBeFocused();
  await page.keyboard.press('Alt+F5');
  await expect(peek(page)).toContainText('변경 2/2');
  await page.keyboard.press('Escape');
  await expect(peek(page)).toHaveCount(0);
  await page.keyboard.press('Shift+Alt+F5');
  await expect(peek(page)).toContainText('변경 1/2');
  await page.keyboard.press('Shift+Alt+F5');
  await expect(peek(page)).toContainText('변경 2/2');
  await page.keyboard.press('Escape');
  // The text has the focus back, with the cursor at the start of the change.
  await page.keyboard.type('z');
  await expect(line(page, 'zf')).toBeVisible();
});

test('marks and line authors show together and keep to their own places', async ({ page }) => {
  const porcelain = [
    `${'a'.repeat(40)} 1 1 6`,
    'author 홍길동',
    `author-time ${Math.floor(Date.now() / 1000) - 3600}`,
    'summary 첫 커밋',
    'filename a.txt',
    '\ta',
    '',
  ].join('\n');
  await open(page, {
    blameShown: true,
    blames: { '/a.txt': { kind: 'blame', root: '/srv/app', porcelain } },
  });
  await expect(page.locator('.editor-end-note')).toHaveCount(1);
  await expect(marks(page, 'modified')).toHaveCount(1);
  await pressMark(page, 'modified');
  await expect(peek(page)).toBeVisible();
  await expect(page.locator('.editor-end-note')).toHaveCount(1);
  await line(page, 'c').click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect(peek(page)).toHaveCount(0);
  await expect(marks(page, 'modified')).toHaveCount(2);
  await expect(page.locator('.editor-end-note')).toHaveText('아직 커밋되지 않음');
});

test('Korean composed on a changed line keeps its marks until the character is done', async ({
  page,
}) => {
  await open(page);
  await line(page, 'c').click();
  await page.keyboard.press('End');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 });
  // eslint-disable-next-line no-restricted-properties -- checks that nothing happens, which no condition can wait for
  await page.waitForTimeout(400);
  await expect(marks(page, 'modified')).toHaveCount(1);
  await cdp.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '한' });
  await expect(editorText(page)).toContainText('c한');
  await expect(marks(page, 'modified')).toHaveCount(2);
});

test('the menu turns the marks off for every tab and on again', async ({ page }) => {
  await open(page);
  await expect(marks(page, 'modified')).toHaveCount(1);
  await menu(page, '변경 표시 숨기기');
  await expect(marks(page, 'modified')).toHaveCount(0);
  await expect(marks(page, 'added')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('dachsterm.gitChanges.shown'))).toBe('off');
  await menu(page, '변경 표시 보기');
  await expect(marks(page, 'modified')).toHaveCount(1);
});

test('turned off, the tab asks Git nothing', async ({ page }) => {
  await open(page, { marksOff: true });
  // eslint-disable-next-line no-restricted-properties -- checks that nothing happens, which no condition can wait for
  await page.waitForTimeout(300);
  expect(await gitCalls(page)).toEqual({ places: 0, diffs: 0 });
  await expect(marks(page, 'modified')).toHaveCount(0);
});

const unmarked: [string, Setup][] = [
  ['outside a repository', { places: { '/a.txt': { kind: 'outside' } } }],
  [
    'untracked',
    {
      diffs: {
        'indexWorktree:a.txt': {
          original: { kind: 'absent' },
          modified: sides(INDEX, DISK).modified,
        },
      },
    },
  ],
  [
    'binary in Git',
    {
      diffs: {
        'indexWorktree:a.txt': {
          original: { kind: 'binary', format: 'PNG' },
          modified: sides(INDEX, DISK).modified,
        },
      },
    },
  ],
  [
    'too large',
    {
      diffs: {
        'indexWorktree:a.txt': {
          original: sides(INDEX, DISK).original,
          modified: { kind: 'tooLarge' },
        },
      },
    },
  ],
  ['unreadable', { diffs: { 'indexWorktree:a.txt': { fail: '연결이 끊겼습니다' } } }],
];
for (const [name, setup] of unmarked)
  test(`a file ${name} has no marks and no menu entries for changes`, async ({ page }) => {
    await open(page, setup);
    await expect.poll(async () => (await gitCalls(page)).places).toBe(1);
    // eslint-disable-next-line no-restricted-properties -- checks that nothing happens, which no condition can wait for
    await page.waitForTimeout(300);
    await expect(page.locator('.editor-host .editor-change')).toHaveCount(0);
    await editorText(page).locator('.view-line').first().click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: '변경 표시 숨기기' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /다음 변경/ })).toHaveCount(0);
  });

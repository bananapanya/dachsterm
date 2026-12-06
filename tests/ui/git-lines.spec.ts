import { expect, test, type Page } from '@playwright/test';
import type { DiffSide, GitFileDiff } from '../../src/features/editor/gitFileDiff';
import type { GitLinesResult } from '../../src/features/editor/gitLines';
import type { GitRow } from '../../src/features/git/gitViewModel';
import type {} from './fixtures/file-tab';

// GV.1: the diff tab's right-click entries for chosen lines.
const text = (
  value: string,
  over: Partial<Extract<DiffSide, { kind: 'text' }>> = {},
): DiffSide => ({
  kind: 'text',
  text: value,
  encoding: 'utf-8',
  lossy: false,
  hash: `hash-${value.length}`,
  ...over,
});

async function open(
  page: Page,
  diffs: Record<string, GitFileDiff>,
  row: Partial<GitRow> = {},
  applyAnswers: GitLinesResult[] = [],
) {
  await page.addInitScript(
    (value) => {
      window.__fileTab = value as typeof window.__fileTab;
    },
    {
      files: {},
      status: 'connected',
      calls: [],
      opened: [],
      writes: [],
      answers: [],
      diffs,
      diffCalls: [],
      applies: [],
      applyAnswers,
    } satisfies Window['__fileTab'],
  );
  await page.goto('/tests/ui/fixtures/file-tab.html');
  await expect(page.getByRole('tab', { name: '터미널' })).toBeVisible();
  const value: GitRow = {
    key: 'k',
    group: 'changes',
    path: 'a.ts',
    oldPath: null,
    change: 'modified',
    readable: true,
    ...row,
  };
  await page.evaluate((r) => window.__fileTab.openDiff!(r, true), value);
}

const before = 'one\ntwo\nthree\nfour\nfive\n';
const after = 'one\nTWO\nthree\nFOUR\nfive\n';
const changed = { 'indexWorktree:a.ts': { original: text(before), modified: text(after) } };
const left = (page: Page) => page.locator('.editor.original .view-lines');
const right = (page: Page) => page.locator('.editor.modified .view-lines:not(.line-delete)');
const entry = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
const banner = (page: Page) => page.locator('[data-git-lines][role="alert"]');
const applies = (page: Page) => page.evaluate(() => window.__fileTab.applies ?? []);

async function rightClick(page: Page, side: typeof right, line: string) {
  const target = side(page).getByText(line, { exact: true });
  await expect(target).toBeVisible();
  await target.click({ button: 'right' });
}

/** The editor's menu takes a click only 100ms after it is drawn, against accidental clicks. */
async function choose(page: Page, name: string) {
  await expect(entry(page, name)).toBeVisible();
  // eslint-disable-next-line no-restricted-properties -- the editor menu ignores clicks for 100ms after it opens
  await page.waitForTimeout(200);
  await entry(page, name).click();
}

const action = (over: Record<string, unknown>) => ({
  source: { kind: 'ssh', connectionId: 'c1' },
  root: '/srv/app',
  action: {
    kind: 'lines',
    path: 'a.ts',
    oldPath: null,
    op: 'stage',
    untracked: false,
    old: [],
    new: [],
    seen: { original: `hash-${before.length}`, modified: `hash-${after.length}` },
    ...over,
  },
});

test('the changed side stages the change at the cursor, from either side', async ({ page }) => {
  await open(page, changed);
  await rightClick(page, right, 'TWO');
  await expect(entry(page, '이 변경 되돌리기…')).toBeVisible();
  await expect(entry(page, '선택한 줄 stage')).toHaveCount(0);
  await expect(entry(page, '이 변경 unstage')).toHaveCount(0);
  await choose(page, '이 변경 stage');
  await expect.poll(() => applies(page)).toEqual([action({ old: [[2, 2]], new: [[2, 2]] })]);

  await rightClick(page, left, 'four');
  await choose(page, '이 변경 stage');
  await expect
    .poll(async () => (await applies(page))[1])
    .toEqual(action({ old: [[4, 4]], new: [[4, 4]] }));
});

test('a selection stages its own lines', async ({ page }) => {
  await open(page, changed);
  await right(page).getByText('TWO', { exact: true }).click();
  await right(page)
    .getByText('FOUR', { exact: true })
    .click({ modifiers: ['Shift'] });
  await rightClick(page, right, 'three');
  await expect(entry(page, '이 변경 stage')).toHaveCount(0);
  await expect(entry(page, '선택한 줄 되돌리기…')).toBeVisible();
  await choose(page, '선택한 줄 stage');
  await expect.poll(() => applies(page)).toEqual([action({ old: [], new: [[2, 4]] })]);
});

test('the staged side only unstages, and names a rename', async ({ page }) => {
  await open(
    page,
    { 'headIndex:a.ts': { original: text(before), modified: text(after) } },
    { group: 'staged', change: 'renamed', oldPath: 'old.ts' },
  );
  await rightClick(page, right, 'TWO');
  await expect(entry(page, '이 변경 stage')).toHaveCount(0);
  await expect(entry(page, '이 변경 되돌리기…')).toHaveCount(0);
  await choose(page, '이 변경 unstage');
  await expect
    .poll(() => applies(page))
    .toEqual([action({ op: 'unstage', oldPath: 'old.ts', old: [[2, 2]], new: [[2, 2]] })]);
});

test('an untracked file stages lines of a new file', async ({ page }) => {
  await open(
    page,
    { 'untracked:a.ts': { original: { kind: 'absent' }, modified: text(after) } },
    { group: 'untracked', change: 'untracked' },
  );
  await rightClick(page, right, 'TWO');
  await expect(entry(page, '이 변경 되돌리기…')).toHaveCount(0);
  await choose(page, '이 변경 stage');
  await expect.poll(async () => (await applies(page)).length).toBe(1);
  const sent = (await applies(page))[0] as ReturnType<typeof action>;
  expect(sent.action).toMatchObject({
    op: 'stage',
    untracked: true,
    // The editor's empty left side is one empty line; Git's has none, so that line picks nothing.
    new: [[1, 6]],
    seen: { original: null },
  });
});

test('a discard asks first, and does nothing when cancelled', async ({ page }) => {
  await open(page, changed);
  await rightClick(page, right, 'FOUR');
  await choose(page, '이 변경 되돌리기…');
  const dialog = page.getByRole('dialog', { name: '작업 트리의 변경 되돌리기' });
  await expect(dialog).toContainText('되살릴 수 없습니다');
  await dialog.getByRole('button', { name: '취소' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await applies(page)).toEqual([]);

  await rightClick(page, right, 'FOUR');
  await choose(page, '이 변경 되돌리기…');
  await dialog.getByRole('button', { name: '되돌리기', exact: true }).click();
  await expect
    .poll(() => applies(page))
    .toEqual([action({ op: 'discard', old: [[4, 4]], new: [[4, 4]] })]);
});

test('says why the lines were not applied', async ({ page }) => {
  await open(page, changed, {}, [
    { kind: 'failed', commands: [], reason: 'lineEndings', detail: '' },
    { kind: 'failed', commands: [], reason: 'git', detail: 'error: patch failed: a.ts:2' },
  ]);
  await rightClick(page, right, 'TWO');
  await choose(page, '이 변경 stage');
  await expect(banner(page)).toContainText('파일 전체의 줄바꿈이 바뀌므로');
  await rightClick(page, right, 'TWO');
  await choose(page, '이 변경 stage');
  await expect(banner(page)).toHaveText('error: patch failed: a.ts:2');
  // Where nothing changed, nothing is sent.
  await rightClick(page, right, 'five');
  await choose(page, '이 변경 stage');
  await expect(banner(page)).toHaveText('커서나 선택한 곳에 변경된 줄이 없습니다.');
  expect(await applies(page)).toHaveLength(2);
});

test('refuses lines the editor and Git may number differently, and unsaved edits', async ({
  page,
}) => {
  await open(page, {
    'indexWorktree:a.ts': { original: text(before), modified: text(after, { lossy: true }) },
  });
  await rightClick(page, right, 'TWO');
  await choose(page, '이 변경 stage');
  await expect(banner(page)).toContainText('일부 글자를 읽지 못한 파일');
  expect(await applies(page)).toEqual([]);
});

test('unsaved edits are saved before lines are staged', async ({ page }) => {
  await open(page, changed);
  await right(page).getByText('five', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await rightClick(page, right, 'TWO');
  await choose(page, '이 변경 stage');
  await expect(banner(page)).toHaveText('저장하지 않은 수정이 있습니다. 저장한 뒤 다시 하세요.');
  expect(await applies(page)).toEqual([]);
});

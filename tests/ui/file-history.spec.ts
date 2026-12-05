import { expect, test, type Page } from '@playwright/test';
import type { FileLog } from '../../src/features/git/fileHistory';
import type { DiffFile } from '../../src/features/git/gitDiff';
import type { GitViewResult } from '../../src/features/git/gitViewModel';
import type { GitGraphResult } from '../../src/features/git/commitGraphModel';
import type {} from './fixtures/git-view';

const hash = (letter: string) => letter.repeat(40);
const repo: GitViewResult = {
  kind: 'repo',
  root: '/srv/app',
  branch: 'main',
  oid: 'abc',
  upstream: null,
  ahead: 0,
  behind: 0,
  truncated: false,
  entries: [
    { path: 'src/새 이름.ts', oldPath: null, index: null, worktree: 'modified', readable: true },
    { path: 'notes.txt', oldPath: null, index: null, worktree: 'untracked', readable: true },
  ],
};
const graph: GitGraphResult = {
  kind: 'graph',
  hasMore: false,
  commits: [
    {
      hash: hash('a'),
      parents: [],
      author: 'x',
      time: 1,
      subject: 'root',
      refs: [
        { kind: 'branch', name: 'main', current: true },
        { kind: 'branch', name: 'feat/x', current: false },
        { kind: 'tag', name: 'v1', current: false },
      ],
    },
  ],
};
const change = (path: string, over: Partial<DiffFile> = {}): DiffFile => ({
  path,
  oldPath: null,
  change: 'modified',
  added: null,
  removed: null,
  binary: false,
  readable: true,
  ...over,
});
const fileLog: FileLog = {
  kind: 'log',
  root: '/srv/app',
  path: 'src/새 이름.ts',
  hasMore: false,
  commits: [
    {
      hash: hash('e'),
      parents: [hash('d')],
      author: '홍길동',
      time: 1_700_000_000,
      subject: '이름 바꾼 뒤 수정',
      files: [change('src/새 이름.ts')],
    },
    {
      hash: hash('d'),
      parents: [hash('b')],
      author: '홍길동',
      time: 1_690_000_000,
      subject: '파일 옮기기',
      files: [change('src/새 이름.ts', { change: 'renamed', oldPath: 'old.ts' })],
    },
    {
      hash: hash('b'),
      parents: [],
      author: 'kim',
      time: 1_680_000_000,
      subject: '처음',
      files: [change('old.ts', { change: 'added' })],
    },
  ],
};

type Setup = Partial<Omit<Window['__gitView'], 'calls' | 'reviewed' | 'sent' | 'opens'>>;
async function open(page: Page, setup: Setup = {}) {
  await page.addInitScript(
    (value) => {
      window.__gitView = value as typeof window.__gitView;
    },
    {
      result: repo,
      graph,
      detail: 'none',
      tab: 'ssh',
      status: 'connected',
      directory: '/srv/app/src',
      reviewable: true,
      reviewed: 0,
      calls: [],
      buffer: 'normal',
      sent: [],
      opens: [],
      fileLog,
      ...setup,
    } satisfies Window['__gitView'],
  );
  await page.goto('/tests/ui/fixtures/git-view.html');
  await expect(page.locator('.git-view').first()).toBeVisible();
}
const state = (page: Page) => page.evaluate(() => window.__gitView);
const history = (page: Page) => page.getByRole('region', { name: '파일 기록' });
const rows = (page: Page) => history(page).getByRole('list', { name: '이 파일을 바꾼 커밋' });
const row = (page: Page, subject: string) => rows(page).getByRole('button', { name: subject });
const choose = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true }).click();

test('a Git row opens its file history, and a row opens that commit under its own name', async ({
  page,
}) => {
  await open(page);
  // An untracked file has no history yet.
  await page.locator('.git-row', { hasText: 'notes.txt' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '파일 기록' })).toBeDisabled();
  await page.keyboard.press('Escape');

  await page.locator('.git-row', { hasText: '새 이름.ts' }).click({ button: 'right' });
  await choose(page, '파일 기록');
  await expect(history(page)).toContainText('파일 기록 · 새 이름.ts');
  await expect(rows(page).locator('.git-row-name')).toHaveText([
    '이름 바꾼 뒤 수정',
    '파일 옮기기',
    '처음',
  ]);
  await expect(row(page, '파일 옮기기').locator('.file-history-renamed')).toHaveText('R');
  await expect(row(page, '처음')).toContainText('kim');
  await expect(page.locator('.git-view-branch')).toBeHidden();
  const asked = (await state(page)).calls.filter((c) => c.command === 'git_file_log');
  expect(asked.map((c) => c.args)).toEqual([
    { source: { kind: 'ssh', connectionId: 'c1' }, folder: '/srv/app', path: 'src/새 이름.ts' },
  ]);

  await row(page, '처음').click();
  await row(page, '파일 옮기기').dblclick();
  await expect
    .poll(async () => (await state(page)).opens)
    .toEqual([
      [`commit:${hash('b')}:null:old.ts`, false],
      // A double click is two clicks, then the pinned open.
      [`commit:${hash('d')}:${hash('b')}:src/새 이름.ts`, false],
      [`commit:${hash('d')}:${hash('b')}:src/새 이름.ts`, false],
      [`commit:${hash('d')}:${hash('b')}:src/새 이름.ts`, true],
    ]);

  // Closing finds the Git view as it was.
  await page.getByRole('button', { name: '파일 기록 닫기' }).click();
  await expect(history(page)).toHaveCount(0);
  await expect(page.locator('.git-view-branch')).toBeVisible();
});

test('two picked commits compare, the older on the left under its old name', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.__gitHistory('/srv/app/src', '새 이름.ts'));
  await expect(row(page, '처음')).toBeVisible();
  const asked = (await state(page)).calls.find((c) => c.command === 'git_file_log');
  expect(asked?.args).toMatchObject({ folder: '/srv/app/src', path: '새 이름.ts' });

  // With one row picked there is nothing to compare with.
  await row(page, '이름 바꾼 뒤 수정').click({ modifiers: ['ControlOrMeta'] });
  await row(page, '이름 바꾼 뒤 수정').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '선택한 커밋과 비교' })).toBeDisabled();
  await page.keyboard.press('Escape');

  await row(page, '처음').click({ modifiers: ['ControlOrMeta'] });
  await expect(rows(page).locator('[aria-pressed="true"]')).toHaveCount(2);
  await row(page, '이름 바꾼 뒤 수정').click({ button: 'right' });
  await choose(page, '선택한 커밋과 비교');
  await row(page, '처음').click({ button: 'right' });
  await choose(page, '커밋 해시 복사');
  const after = await state(page);
  expect(after.opens).toEqual([[`compare:${hash('b')}:${hash('e')}:old.ts:src/새 이름.ts`, true]]);
  expect(after.calls.find((c) => c.command === 'clipboard_write_text')?.args).toEqual({
    text: hash('b'),
  });
});

test('a WSL tab asks with its own target, and says what went wrong', async ({ page }) => {
  await open(page, { tab: 'local', fileLog: 'git을 찾을 수 없습니다' });
  await page.evaluate(() => window.__gitHistory('/home/me/app', 'a.txt'));
  await expect(history(page)).toContainText('git을 찾을 수 없습니다');
  const asked = (await state(page)).calls.find((c) => c.command === 'git_file_log');
  expect(asked?.args).toEqual({
    source: { kind: 'local', targetId: 'wsl:U' },
    folder: '/home/me/app',
    path: 'a.txt',
  });
});

test('a branch or tag compares with the current branch in the review', async ({ page }) => {
  await open(page);
  await page.locator('.git-graph-ref[data-kind="branch"]', { hasText: 'feat/x' }).click({
    button: 'right',
  });
  await choose(page, '현재 브랜치와 비교');
  await page.locator('.git-graph-ref[data-kind="tag"]').click({ button: 'right' });
  await choose(page, '현재 브랜치와 비교');
  await page.locator('.git-graph-ref[data-kind="branch"]', { hasText: 'main' }).click({
    button: 'right',
  });
  await expect(page.getByRole('menuitem', { name: '현재 브랜치와 비교' })).toBeDisabled();
  expect((await state(page)).reviewBases).toEqual([
    [{ kind: 'refs', left: 'HEAD', right: 'refs/heads/feat/x' }, null],
    [{ kind: 'refs', left: 'HEAD', right: 'refs/tags/v1' }, null],
  ]);
});

test('this PC and WSL tabs open the change review from the Git view and a worktree', async ({
  page,
}) => {
  await open(page, {
    tab: 'local',
    appLinks: true,
    directory: '/home/me/app',
    worktrees: {
      worktrees: [
        {
          path: '/home/me/app',
          branch: 'main',
          main: true,
          current: true,
          locked: false,
          prunable: false,
          changes: null,
          ahead: null,
          behind: null,
        },
        {
          path: '/home/me/app-feat',
          branch: 'feat',
          main: false,
          current: false,
          locked: false,
          prunable: false,
          changes: null,
          ahead: null,
          behind: null,
        },
      ],
    },
  });
  await page.getByRole('button', { name: 'Git 더 보기' }).click();
  await choose(page, '변경 검토');
  await page
    .getByRole('region', { name: '작업 트리', exact: true })
    .locator('.git-worktree-row')
    .filter({ hasText: 'app-feat' })
    .click({ button: 'right' });
  await choose(page, '변경 검토');
  await expect
    .poll(async () => (await state(page)).reviewBases)
    .toEqual([
      [null, null],
      [null, '/home/me/app-feat'],
    ]);
});

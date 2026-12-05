import { expect, test, type Page } from '@playwright/test';
import type { GitViewEntry, GitViewResult } from '../../src/features/git/gitViewModel';
import type { CommitDetail, GitGraphResult } from '../../src/features/git/commitGraphModel';
import type { StashList } from '../../src/features/git/gitManage';
import type {} from './fixtures/git-view';

// GV.5: branch, stash, tag, undo and .gitignore actions of the Git view, on their menus.
const hash = (letter: string) => letter.repeat(40);
const graph: GitGraphResult = {
  kind: 'graph',
  hasMore: false,
  commits: [
    {
      hash: hash('a'),
      parents: [hash('b')],
      author: 'x',
      time: 1700000000,
      subject: 'top',
      refs: [
        { kind: 'branch', name: 'main', current: true },
        { kind: 'tag', name: 'v1', current: false },
      ],
    },
    {
      hash: hash('b'),
      parents: [],
      author: 'x',
      time: 1,
      subject: 'root',
      refs: [{ kind: 'branch', name: 'feat', current: false }],
    },
  ],
};
const stashDetail: CommitDetail = {
  hash: hash('5'),
  parents: [hash('a')],
  author: 'x',
  time: 1700000000,
  message: 'On main: 반쯤',
  truncated: false,
  files: [
    {
      path: 'src/half.ts',
      oldPath: null,
      change: 'modified',
      added: 1,
      removed: 0,
      binary: false,
      readable: true,
    },
  ],
};
const stashes: StashList = {
  truncated: false,
  stashes: [
    { index: 0, hash: hash('5'), time: 1700000000, subject: 'On main: 반쯤' },
    { index: 1, hash: hash('6'), time: 1600000000, subject: 'WIP on feat: 1a2b3c4 root' },
  ],
};
const entry = (path: string, over: Partial<GitViewEntry>): GitViewEntry => ({
  path,
  oldPath: null,
  index: null,
  worktree: null,
  readable: true,
  ...over,
});
const repo: GitViewResult = {
  kind: 'repo',
  root: '/srv/app',
  branch: 'main',
  oid: hash('a'),
  upstream: 'origin/main',
  ahead: 2,
  behind: 0,
  truncated: false,
  entries: [
    entry('src/edit.ts', { worktree: 'modified' }),
    entry('logs/run.log', { worktree: 'untracked' }),
    entry('merge.txt', { index: 'conflict', worktree: 'conflict' }),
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
      detail: stashDetail,
      tab: 'ssh',
      status: 'connected',
      directory: '/srv/app',
      reviewable: false,
      reviewed: 0,
      calls: [],
      buffer: 'normal',
      sent: [],
      opens: [],
      tags: ['v1', 'v0.9'],
      ...setup,
    } satisfies Window['__gitView'],
  );
  await page.goto('/tests/ui/fixtures/git-view.html');
}
const state = (page: Page) => page.evaluate(() => window.__gitView);
const actions = async (page: Page) =>
  (await state(page)).calls.filter((c) => c.command === 'git_apply').map((c) => c.args.action);
const lastAction = async (page: Page) => (await actions(page)).at(-1);
const menuItems = (page: Page) => page.getByRole('menuitem');
const choose = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true }).click();
const group = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const rowOf = (page: Page, groupName: string, text: string) =>
  group(page, groupName).locator('.git-row').filter({ hasText: text });
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const typed = async (page: Page, line: string) => {
  // Nothing in this fixture reports the terminal, so typing is asked first.
  await dialog(page, '터미널에 입력').getByRole('button', { name: '입력', exact: true }).click();
  await expect.poll(async () => (await state(page)).sent.at(-1)).toBe(`${line}\r`);
};

test('a branch in the picker deletes with -d, and asks again before -D', async ({ page }) => {
  await open(page, {
    applyResults: [
      {
        kind: 'failed',
        commands: ['git branch -d -- feat'],
        reason: 'notMerged',
        detail: "error: the branch 'feat' is not fully merged",
      },
    ],
  });
  await page.locator('.git-view-branch').click();
  const picker = dialog(page, '브랜치 전환');
  await picker.getByRole('option', { name: 'feat', exact: true }).click({ button: 'right' });
  await expect(menuItems(page)).toHaveText([
    '이름 바꾸기…',
    '삭제…',
    '현재 브랜치(main)에 병합…',
    '현재 브랜치(main)를 이 위로 rebase…',
    '새 작업 트리…',
  ]);
  await choose(page, '삭제…');
  await expect(picker).toHaveCount(0);
  const ask = dialog(page, '브랜치 삭제');
  await expect(ask).toContainText('feat');
  await expect(ask.getByRole('button', { name: '취소', exact: true })).toBeFocused();
  await ask.getByRole('button', { name: '삭제', exact: true }).click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'branchDelete', name: 'feat', force: false });

  const force = dialog(page, '브랜치 강제 삭제');
  await expect(force).toContainText('병합되지 않은 커밋');
  await expect(force.getByRole('button', { name: '취소', exact: true })).toBeFocused();
  await force.getByRole('button', { name: '강제 삭제 (-D)' }).click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'branchDelete', name: 'feat', force: true });
  expect(await actions(page)).toHaveLength(2);
});

test('the current branch is renamed from the header, and cannot be deleted', async ({ page }) => {
  await open(page);
  await page.locator('.git-view-branch').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /^삭제…/ })).toBeDisabled();
  await choose(page, '이름 바꾸기…');
  const rename = dialog(page, '브랜치 이름 바꾸기');
  const field = rename.getByRole('textbox', { name: '새 이름' });
  await expect(field).toHaveValue('main');
  await field.fill('trunk');
  await rename.getByRole('button', { name: '이름 바꾸기', exact: true }).click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'branchRename', from: 'main', to: 'trunk' });
});

test('a remote branch is deleted on its remote through the terminal, after a warning', async ({
  page,
}) => {
  await open(page);
  await page.locator('.git-view-branch').click();
  await dialog(page, '브랜치 전환')
    .getByRole('option', { name: 'origin/only-remote' })
    .click({ button: 'right' });
  await expect(menuItems(page)).toHaveText([
    '원격에서 삭제…',
    '현재 브랜치(main)에 병합…',
    '현재 브랜치(main)를 이 위로 rebase…',
  ]);
  await choose(page, '원격에서 삭제…');
  const ask = dialog(page, '원격 브랜치 삭제');
  await expect(ask.locator('pre')).toHaveText('git push origin --delete only-remote');
  await expect(ask.getByRole('button', { name: '취소', exact: true })).toBeFocused();
  await ask.getByRole('button', { name: '원격에서 삭제', exact: true }).click();
  await typed(page, 'git push origin --delete only-remote');
  expect(await actions(page)).toEqual([]);
});

test('tags: the picker lists them and a graph pill opens the same menu', async ({ page }) => {
  await open(page);
  await page.locator('.git-view-branch').click();
  const picker = dialog(page, '브랜치 전환');
  await expect(picker.getByText('태그', { exact: true })).toBeVisible();
  // Choosing a tag opens its menu; there is nothing to switch to.
  await picker.getByRole('option', { name: 'v0.9' }).click();
  await expect(menuItems(page)).toHaveText(['원격에 push (origin)', '삭제…']);
  await choose(page, '삭제…');
  const ask = dialog(page, '태그 삭제');
  await expect(ask).toContainText('v0.9');
  await ask.getByRole('button', { name: '삭제', exact: true }).click();
  await expect.poll(() => lastAction(page)).toEqual({ kind: 'tagDelete', name: 'v0.9' });

  await page.locator('.git-graph-ref[data-kind="tag"]').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '해시 복사' })).toHaveCount(0);
  await choose(page, '원격에 push (origin)');
  await typed(page, 'git push origin refs/tags/v1');

  await page.locator('.git-graph-ref[data-kind="branch"]', { hasText: 'feat' }).click({
    button: 'right',
  });
  await expect(menuItems(page)).toHaveText([
    '이름 바꾸기…',
    '삭제…',
    '현재 브랜치(main)에 병합…',
    '현재 브랜치(main)를 이 위로 rebase…',
    '새 작업 트리…',
  ]);
  await page.keyboard.press('Escape');
  // The rest of the row still opens the commit's own menu.
  await page.locator('.git-graph-subject', { hasText: 'root' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '해시 복사' })).toBeVisible();
});

test('the stash group appears only with entries and acts on the entry it shows', async ({
  page,
  browser,
}) => {
  await open(page, { stashes });
  const stash = group(page, 'stash');
  await expect(stash.locator('.git-group-head')).toHaveText(/stash\s*2/);
  await expect(stash.locator('.git-stash-row .git-row-name')).toHaveText(['반쯤', '1a2b3c4 root']);
  await expect(stash.locator('.git-stash-row').first()).toHaveAttribute('title', /stash@\{0\}/);

  await stash.locator('.git-stash-row').nth(1).click({ button: 'right' });
  await expect(menuItems(page)).toHaveText(['내용 보기', '적용', '꺼내기', '삭제…']);
  await choose(page, '적용');
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'stashApply', index: 1, hash: hash('6'), pop: false });
  await stash.locator('.git-stash-row').first().click({ button: 'right' });
  await choose(page, '꺼내기');
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'stashApply', index: 0, hash: hash('5'), pop: true });

  await stash.locator('.git-stash-row').first().click({ button: 'right' });
  await choose(page, '삭제…');
  const drop = dialog(page, 'stash 삭제');
  await expect(drop).toContainText('stash@{0}');
  await expect(drop.getByRole('button', { name: '취소', exact: true })).toBeFocused();
  await drop.getByRole('button', { name: '삭제', exact: true }).click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'stashDrop', index: 0, hash: hash('5') });

  // Its contents open like a commit's: files against the commit it was made on.
  await stash.locator('.git-stash-row').first().click({ button: 'right' });
  await choose(page, '내용 보기');
  await stash.locator('.git-row', { hasText: 'half.ts' }).click();
  await expect
    .poll(async () => (await state(page)).opens)
    .toEqual([[`commit:${hash('5')}:${hash('a')}:src/half.ts`, false]]);

  const context = await browser.newContext();
  const none = await context.newPage();
  await open(none);
  await expect(none.locator('.git-groups')).toBeVisible();
  await expect(group(none, 'stash')).toHaveCount(0);
  await context.close();
});

test('a file is stashed alone, and an untracked one can be ignored by name or extension', async ({
  page,
}) => {
  await open(page);
  await rowOf(page, '변경', 'edit.ts').click({ button: 'right' });
  await choose(page, '이 파일만 stash');
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'stashPaths', paths: ['src/edit.ts'], includeUntracked: false });

  await rowOf(page, '충돌', 'merge.txt').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '이 파일만 stash' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await rowOf(page, '추적 안 함', 'run.log').click({ button: 'right' });
  await choose(page, '.gitignore에 추가…');
  const ignore = dialog(page, '.gitignore에 추가');
  await expect(ignore.getByRole('radio')).toHaveCount(3);
  await expect(ignore.getByRole('radio', { name: /이 파일만/ })).toBeChecked();
  await expect(ignore.locator('code')).toHaveText([
    'logs/run.log',
    '/logs/run.log',
    'run.log',
    '*.log',
  ]);
  await ignore.getByRole('radio', { name: /이 확장자의 모든 파일/ }).check();
  await ignore.getByRole('button', { name: '추가', exact: true }).click();
  await expect.poll(() => lastAction(page)).toEqual({ kind: 'ignoreAdd', pattern: '*.log' });
});

test('undoing the last commit always asks, and warns when it was pushed', async ({
  page,
  browser,
}) => {
  await open(page);
  await page.getByRole('button', { name: '커밋 더 보기' }).click();
  await choose(page, '마지막 커밋 취소…');
  let ask = dialog(page, '마지막 커밋 취소');
  await expect(ask).toContainText('reset --soft HEAD~1');
  await expect(ask.getByRole('note')).toHaveCount(0);
  await expect(ask.getByRole('button', { name: '취소', exact: true })).toBeFocused();
  await ask.getByRole('button', { name: '커밋 취소', exact: true }).click();
  await expect.poll(() => lastAction(page)).toEqual({ kind: 'undoCommit', head: hash('a') });

  const context = await browser.newContext();
  const pushed = await context.newPage();
  await open(pushed, {
    result: { ...repo, ahead: 0 } as GitViewResult,
    applyResult: { kind: 'failed', commands: [], reason: 'changed', detail: '' },
  });
  await pushed.getByRole('button', { name: '커밋 더 보기' }).click();
  await choose(pushed, '마지막 커밋 취소…');
  ask = dialog(pushed, '마지막 커밋 취소');
  await expect(ask.getByRole('note')).toContainText('origin/main');
  await ask.getByRole('button', { name: '커밋 취소', exact: true }).click();
  await expect(pushed.locator('.git-view-error')).toHaveText(
    '목록이 그 사이 바뀌었습니다. 새로 고친 뒤 다시 하세요.',
  );
  await context.close();
});

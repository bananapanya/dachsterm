import { expect, test, type Page } from '@playwright/test';
import type { GitGraphResult } from '../../src/features/git/commitGraphModel';
import type { GitProgress } from '../../src/features/git/gitIntegrate';
import type { GitViewEntry, GitViewResult } from '../../src/features/git/gitViewModel';
import type {} from './fixtures/git-view';

// GV.6 and GV.8 in the Git view: merge and rebase from a branch's menu, the commit graph's
// actions, the line of an operation in progress, and taking sides of an unresolved file.
const hash = (letter: string) => letter.repeat(40);
const graph: GitGraphResult = {
  kind: 'graph',
  hasMore: false,
  commits: [
    {
      hash: hash('a'),
      parents: [hash('c'), hash('b')],
      author: 'x',
      time: 1700000000,
      subject: 'merged',
      refs: [{ kind: 'branch', name: 'main', current: true }],
    },
    {
      hash: hash('b'),
      parents: [hash('c')],
      author: 'x',
      time: 1600000000,
      subject: '고친 것',
      refs: [{ kind: 'branch', name: 'feat', current: false }],
    },
    {
      hash: hash('c'),
      parents: [],
      author: 'x',
      time: 1,
      subject: 'root',
      refs: [],
    },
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
  upstream: null,
  ahead: 0,
  behind: 0,
  truncated: false,
  entries: [entry('src/edit.ts', { worktree: 'modified' })],
};
const merging: GitProgress = {
  operation: 'merge',
  ours: 'main',
  theirs: 'feat',
  branch: null,
  step: null,
};
const rebasing: GitProgress = {
  operation: 'rebase',
  ours: 'main',
  theirs: '1a2b3c4 고친 것',
  branch: 'feat',
  step: [1, 2],
};
const conflicted = (progress: GitProgress | null, code = 'UU'): GitViewResult => ({
  ...repo,
  branch: progress?.operation === 'rebase' ? null : 'main',
  progress,
  entries: [entry('merge.txt', { index: 'conflict', worktree: 'conflict', conflict: code })],
});

type Setup = Partial<Omit<Window['__gitView'], 'calls' | 'reviewed' | 'sent' | 'opens'>>;
async function open(page: Page, setup: Setup = {}) {
  await page.addInitScript(
    (value) => {
      window.__gitView = value as typeof window.__gitView;
    },
    {
      result: repo,
      graph,
      detail: 'no detail',
      tab: 'ssh',
      status: 'connected',
      directory: '/srv/app',
      reviewable: false,
      reviewed: 0,
      calls: [],
      buffer: 'normal',
      sent: [],
      opens: [],
      ...setup,
    } satisfies Window['__gitView'],
  );
  await page.goto('/tests/ui/fixtures/git-view.html');
}
const state = (page: Page) => page.evaluate(() => window.__gitView);
const actions = async (page: Page) =>
  (await state(page)).calls.filter((c) => c.command === 'git_apply').map((c) => c.args.action);
const lastAction = async (page: Page) => (await actions(page)).at(-1);
const choose = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true }).click();
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const button = (scope: Page | ReturnType<Page['locator']>, name: string) =>
  scope.getByRole('button', { name, exact: true });
const row = (page: Page, subject: string) =>
  page.locator('.git-graph-row').filter({ hasText: subject });
const conflictRow = (page: Page) =>
  page.getByRole('region', { name: '충돌', exact: true }).locator('.git-row');
const line = (page: Page) => page.getByRole('group', { name: '진행 중인 Git 작업' });

test('a branch merges and rebases into the current one, each after a dialog', async ({ page }) => {
  await open(page);
  await page.locator('.git-graph-ref[data-kind="branch"]', { hasText: 'feat' }).click({
    button: 'right',
  });
  await choose(page, '현재 브랜치(main)에 병합…');
  const merge = dialog(page, '현재 브랜치에 병합');
  await expect(merge).toContainText('feat');
  await expect(merge).toContainText('main');
  await expect(button(merge, '취소')).toBeFocused();
  await button(merge, '병합').click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'merge', name: 'refs/heads/feat', head: hash('a') });

  await page.locator('.git-graph-ref[data-kind="branch"]', { hasText: 'feat' }).click({
    button: 'right',
  });
  await choose(page, '현재 브랜치(main)를 이 위로 rebase…');
  const rebase = dialog(page, '현재 브랜치를 rebase');
  await expect(rebase.getByRole('note')).toContainText('강제 push');
  await button(rebase, 'rebase').click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'rebase', onto: 'refs/heads/feat', head: hash('a') });
});

test('a merge that stops for conflicts says so instead of failing', async ({ page }) => {
  await open(page, {
    applyResult: {
      kind: 'paused',
      commands: ['git merge --no-edit feat'],
      operation: 'merge',
      conflicts: 2,
      detail: 'Auto-merging a',
    },
  });
  await page.locator('.git-graph-ref[data-kind="branch"]', { hasText: 'feat' }).click({
    button: 'right',
  });
  await choose(page, '현재 브랜치(main)에 병합…');
  await button(dialog(page, '현재 브랜치에 병합'), '병합').click();
  await expect(page.locator('.git-view-error')).toHaveText(
    '충돌로 멈췄습니다. 충돌 파일 2개를 해결한 뒤 계속하세요.',
  );
  await page.locator('.git-output summary').click();
  await expect(page.locator('.git-output li').first()).toContainText('멈춤');
});

test('a commit row cherry-picks, reverts, checks out and branches after asking', async ({
  page,
}) => {
  await open(page);
  await row(page, '고친 것').click({ button: 'right' });
  await choose(page, 'cherry-pick…');
  const pick = dialog(page, '커밋 cherry-pick');
  await expect(pick).toContainText('bbbbbbb 고친 것');
  await button(pick, 'cherry-pick').click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'cherryPick', commit: hash('b'), head: hash('a') });

  // Git's own message is sent as none, so Git writes it; an edited one is the user's.
  await row(page, '고친 것').click({ button: 'right' });
  await choose(page, '되돌리는 커밋 만들기…');
  let revert = dialog(page, '되돌리는 커밋 만들기');
  const message = revert.getByRole('textbox', { name: '커밋 메시지' });
  await expect(message).toHaveValue(`Revert "고친 것"\n\nThis reverts commit ${hash('b')}.`);
  await button(revert, '커밋 만들기').click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'revert', commit: hash('b'), head: hash('a'), message: '' });
  await row(page, '고친 것').click({ button: 'right' });
  await choose(page, '되돌리는 커밋 만들기…');
  revert = dialog(page, '되돌리는 커밋 만들기');
  await revert.getByRole('textbox', { name: '커밋 메시지' }).fill('고친 것을 되돌림');
  await button(revert, '커밋 만들기').click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'revert', commit: hash('b'), head: hash('a'), message: '고친 것을 되돌림' });

  await row(page, 'root').click({ button: 'right' });
  await choose(page, '이 커밋으로 checkout…');
  const checkout = dialog(page, '커밋으로 checkout');
  await expect(checkout.getByRole('note')).toContainText('detached HEAD');
  await expect(button(checkout, '취소')).toBeFocused();
  await button(checkout, 'checkout').click();
  await expect.poll(() => lastAction(page)).toEqual({ kind: 'checkoutCommit', commit: hash('c') });

  await row(page, 'root').click({ button: 'right' });
  await choose(page, '여기서 브랜치 만들기…');
  const branch = dialog(page, '여기서 브랜치 만들기');
  await branch.getByRole('textbox', { name: '이름' }).fill('fix/root');
  await branch.getByRole('checkbox', { name: '만든 브랜치로 전환' }).uncheck();
  await button(branch, '만들기').click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'branchAt', name: 'fix/root', commit: hash('c'), checkout: false });
});

test('a merge commit cannot be picked or reverted here, and says why', async ({ page }) => {
  await open(page);
  await row(page, 'merged').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /^cherry-pick…/ })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: /^되돌리는 커밋 만들기…/ })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: /^cherry-pick…/ })).toContainText('-m');
  await expect(page.getByRole('menuitem', { name: '여기서 브랜치 만들기…' })).toBeEnabled();
});

test('the in-progress line shows only then, and continue waits for the conflicts', async ({
  page,
  browser,
}) => {
  await open(page, { result: conflicted(merging) });
  await expect(line(page)).toContainText('병합 진행 중 · feat → main · 충돌 1개');
  await expect(button(line(page), '건너뛰기')).toHaveCount(0);
  const proceed = button(line(page), '계속');
  await expect(proceed).toHaveAttribute('aria-disabled', 'true');
  // It still answers a click, with the reason.
  await proceed.click({ force: true });
  await expect(page.locator('.git-view-error')).toHaveText(
    '충돌을 모두 해결하고 해결됨으로 표시해야 계속할 수 있습니다.',
  );
  expect(await actions(page)).toEqual([]);

  // Abort asks first: what was resolved so far is lost.
  await button(line(page), '중단').click();
  const abort = dialog(page, '진행 중인 작업 중단');
  await expect(abort).toContainText('병합');
  await expect(button(abort, '취소')).toBeFocused();
  await button(abort, '중단').click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'sequence', operation: 'merge', step: 'abort', message: '' });

  // Resolved: a continue commits with the commit box's message when there is one.
  const context = await browser.newContext();
  const resolved = await context.newPage();
  await open(resolved, { result: { ...repo, progress: merging } });
  await resolved.getByRole('textbox', { name: /커밋 메시지/ }).fill('feat 병합');
  await button(line(resolved), '계속').click();
  await expect
    .poll(() => lastAction(resolved))
    .toEqual({ kind: 'sequence', operation: 'merge', step: 'continue', message: 'feat 병합' });
  await context.close();

  const none = await browser.newContext();
  const clean = await none.newPage();
  await open(clean);
  await expect(clean.locator('.git-groups')).toBeVisible();
  await expect(line(clean)).toHaveCount(0);
  await none.close();
});

test('a rebase can skip a commit, and names its sides the other way round', async ({ page }) => {
  await open(page, { result: conflicted(rebasing, 'DU') });
  await expect(line(page)).toContainText('rebase 진행 중 · feat → main · 1/2 · 충돌 1개');
  await button(line(page), '건너뛰기').click();
  const skip = dialog(page, '이 커밋 건너뛰기');
  await expect(skip).toContainText('1a2b3c4 고친 것');
  await button(skip, '건너뛰기').click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'sequence', operation: 'rebase', step: 'skip', message: '' });

  await conflictRow(page).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /^현재 것으로/ })).toHaveText(
    '현재 것으로 — 파일 지움 (main)',
  );
  await choose(page, '들어오는 것으로 (1a2b3c4 고친 것)');
  const take = dialog(page, '한쪽 내용으로 해결');
  await expect(take).toContainText('merge.txt');
  await expect(button(take, '취소')).toBeFocused();
  await button(take, '해결').click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'resolve', path: 'merge.txt', side: 'theirs', check: false });
});

test('marking a file resolved checks for markers and asks before marking it anyway', async ({
  page,
}) => {
  await open(page, {
    result: conflicted(merging),
    applyResults: [{ kind: 'failed', commands: [], reason: 'markers', detail: '' }],
  });
  await conflictRow(page).click({ button: 'right' });
  await choose(page, '해결됨으로 스테이지');
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'resolve', path: 'merge.txt', side: 'resolved', check: true });
  const markers = dialog(page, '충돌 표지가 남아 있음');
  await expect(markers).toContainText('<<<<<<<');
  await expect(button(markers, '취소')).toBeFocused();
  await button(markers, '그래도 표시').click();
  await expect
    .poll(() => lastAction(page))
    .toEqual({ kind: 'resolve', path: 'merge.txt', side: 'resolved', check: false });
  expect(await actions(page)).toHaveLength(2);
});

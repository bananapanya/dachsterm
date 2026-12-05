import { expect, test, type Page } from '@playwright/test';
import type { GitViewResult } from '../../src/features/git/gitViewModel';
import type { GitGraphResult } from '../../src/features/git/commitGraphModel';
import type { WorktreeList, WorktreeState } from '../../src/features/git/gitWorktree';
import type {} from './fixtures/git-view';

// AW.6: the worktree group of the Git view, and creating and deleting a worktree.
const hash = 'a'.repeat(40);
const graph: GitGraphResult = { kind: 'graph', hasMore: false, commits: [] };
const repo: GitViewResult = {
  kind: 'repo',
  root: '/srv/app',
  branch: 'main',
  oid: hash,
  upstream: null,
  ahead: 0,
  behind: 0,
  truncated: false,
  entries: [],
};
const worktree = (path: string, over: Partial<WorktreeState> = {}): WorktreeState => ({
  path,
  branch: null,
  main: false,
  current: false,
  locked: false,
  prunable: false,
  changes: 0,
  ahead: 0,
  behind: 0,
  ...over,
});
const two: WorktreeList = {
  worktrees: [
    worktree('/srv/app', { branch: 'main', main: true, current: true }),
    worktree('/srv/app-feat', { branch: 'feat', changes: 3, ahead: 2, behind: 1 }),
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
      directory: '/srv/app',
      reviewable: false,
      reviewed: 0,
      calls: [],
      buffer: 'normal',
      sent: [],
      opens: [],
      links: true,
      worktrees: two,
      ...setup,
    } satisfies Window['__gitView'],
  );
  await page.goto('/tests/ui/fixtures/git-view.html');
}
const state = (page: Page) => page.evaluate(() => window.__gitView);
const actions = async (page: Page) =>
  (await state(page)).calls.filter((c) => c.command === 'git_apply').map((c) => c.args.action);
const group = (page: Page) => page.getByRole('region', { name: '작업 트리', exact: true });
const rowOf = (page: Page, text: string) =>
  group(page).locator('.git-worktree-row').filter({ hasText: text });
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const choose = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true }).click();

test('the group shows only when there is more than one worktree', async ({ page }) => {
  await open(page, { worktrees: { worktrees: [two.worktrees[0]!] } });
  await expect
    .poll(async () => (await state(page)).calls.some((c) => c.command === 'git_worktree_list'))
    .toBe(true);
  await expect(group(page)).toHaveCount(0);
});

test('each row shows its branch, changes, distance and the sessions in it', async ({ page }) => {
  await open(page, {
    agents: [
      {
        key: 'ssh:c1/s1',
        machine: 'ssh:c1',
        sessionId: 's1',
        name: '리팩터',
        cwd: '/srv/app-feat/src',
      },
      { key: 'local/s2', machine: 'local', sessionId: 's2', name: '다른 PC', cwd: '/srv/app-feat' },
    ],
  });
  await expect(group(page).locator('.git-group-head')).toContainText('2');
  const main = rowOf(page, 'app');
  await expect(main.first()).toContainText('현재');
  const feat = rowOf(page, 'app-feat');
  await expect(feat).toContainText('feat');
  await expect(feat.locator('.git-worktree-changes')).toHaveText('●3');
  await expect(feat.locator('.git-worktree-sync')).toHaveText('↑2 ↓1');
  await expect(feat.locator('.git-worktree-agents')).toHaveText('1');
  await expect(feat).toHaveAttribute('title', '/srv/app-feat');

  await feat.click({ button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveText([
    '이 폴더에서 터미널 열기',
    '여기서 Claude Code 시작…',
    '여기서 Codex 시작…',
    '변경 검토',
    '경로 복사',
    '세션으로 이동: 리팩터',
    '작업 트리 삭제…',
  ]);
  await choose(page, '여기서 Codex 시작…');
  await feat.click({ button: 'right' });
  await choose(page, '세션으로 이동: 리팩터');
  await feat.click({ button: 'right' });
  await choose(page, '경로 복사');
  await expect
    .poll(async () => (await state(page)).linked)
    .toEqual(['agent:/srv/app-feat:codex', 'session:s1']);
  const copied = (await state(page)).calls.find((c) => c.command === 'clipboard_write_text');
  expect(copied?.args).toEqual({ text: '/srv/app-feat' });

  // The main worktree has no delete, and the viewed one cannot be deleted.
  await main.first().click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: '작업 트리 삭제…' })).toHaveCount(0);
});

test('a delete is stopped with every reason, and Git is not asked', async ({ page }) => {
  await open(page, {
    worktreeCheck: { changes: 2, links: [], linkCount: 0, linkError: null },
    tabsWithin: ['서버 탭'],
    agents: [
      {
        key: 'ssh:c1/s1',
        machine: 'ssh:c1',
        sessionId: 's1',
        name: '리팩터',
        cwd: '/srv/app-feat',
      },
    ],
  });
  await rowOf(page, 'app-feat').click({ button: 'right' });
  await choose(page, '작업 트리 삭제…');
  const ask = dialog(page, '작업 트리 삭제');
  await expect(ask.getByRole('alert')).toContainText('커밋하지 않은 변경이 2개 있습니다');
  await expect(ask.getByRole('alert')).toContainText('에이전트 세션이 돌고 있습니다: 리팩터');
  await expect(ask.getByRole('alert')).toContainText('터미널 탭이 있습니다: 서버 탭');
  await expect(ask.getByRole('button', { name: '삭제', exact: true })).toBeDisabled();
  await expect(ask.getByRole('button', { name: '취소', exact: true })).toBeFocused();
  expect(await actions(page)).toEqual([]);
});

test('a clean worktree is deleted after its links are listed, and its merged branch too', async ({
  page,
}) => {
  await open(page, {
    worktrees: {
      worktrees: [two.worktrees[0]!, worktree('/srv/app-done', { branch: 'done', behind: 4 })],
    },
    worktreeCheck: { changes: 0, links: ['node_modules'], linkCount: 1, linkError: null },
  });
  await rowOf(page, 'app-done').click({ button: 'right' });
  await choose(page, '작업 트리 삭제…');
  const ask = dialog(page, '작업 트리 삭제');
  await expect(ask).toContainText('/srv/app-done');
  await expect(ask.getByRole('note')).toContainText('폴더 링크 1개를 먼저 끊고');
  await expect(ask.locator('.git-worktree-links')).toHaveText('node_modules');
  const branch = ask.getByRole('checkbox', { name: /done 브랜치도 삭제/ });
  await expect(branch).not.toBeChecked();
  await branch.check();
  await ask.getByRole('button', { name: '삭제', exact: true }).click();
  await expect
    .poll(() => actions(page))
    .toEqual([
      { kind: 'worktreeRemove', path: '/srv/app-done' },
      { kind: 'branchDelete', name: 'done', force: false },
    ]);
});

test('a link search that failed stops the delete', async ({ page }) => {
  await open(page, {
    worktreeCheck: { changes: 0, links: [], linkCount: 0, linkError: '파일이 너무 많아' },
  });
  await rowOf(page, 'app-feat').click({ button: 'right' });
  await choose(page, '작업 트리 삭제…');
  const ask = dialog(page, '작업 트리 삭제');
  await expect(ask.getByRole('alert')).toContainText(
    '폴더 링크를 다 확인하지 못했습니다: 파일이 너무 많아',
  );
  await expect(ask.getByRole('button', { name: '삭제', exact: true })).toBeDisabled();
});

test('a new worktree from the group head goes beside the repository', async ({ page }) => {
  await open(page);
  await group(page).locator('.git-group-head').click({ button: 'right' });
  await choose(page, '새 작업 트리…');
  const form = dialog(page, '새 작업 트리');
  await expect(form.getByRole('radio', { name: '새 브랜치(현재 커밋에서)' })).toBeChecked();
  await form.getByRole('textbox', { name: '브랜치 이름' }).fill('fix/login');
  const path = form.getByRole('textbox', { name: '경로' });
  await expect(path).toHaveValue('/srv/app-fix-login');
  await form.getByRole('checkbox', { name: '만든 뒤 터미널 열기' }).check();
  await form.getByRole('checkbox', { name: '만든 뒤 에이전트 시작' }).check();
  await form.getByRole('button', { name: '만들기', exact: true }).click();
  await expect
    .poll(() => actions(page))
    .toEqual([
      { kind: 'worktreeAdd', path: '/srv/app-fix-login', branch: 'fix/login', create: true },
    ]);
  await expect
    .poll(async () => (await state(page)).linked)
    .toEqual(['terminal:/srv/app-fix-login', 'agent:/srv/app-fix-login:claude']);
});

test('a branch menu starts a worktree on that branch, and a taken path is refused', async ({
  page,
}) => {
  await open(page, {
    worktrees: { worktrees: [two.worktrees[0]!] },
    checkedOut: ['refs/heads/main'],
    applyResult: {
      kind: 'failed',
      commands: [],
      reason: 'exists',
      detail: '/srv/app-feat',
    },
  });
  // The group is hidden with one worktree, so the first one starts from a branch.
  await page.locator('.git-view-branch').click();
  await dialog(page, '브랜치 전환')
    .getByRole('option', { name: 'feat', exact: true })
    .click({ button: 'right' });
  await choose(page, '새 작업 트리…');
  const form = dialog(page, '새 작업 트리');
  await expect(form.getByRole('radio', { name: '기존 브랜치' })).toBeChecked();
  await expect(form.getByRole('combobox', { name: '브랜치' })).toHaveValue('feat');
  await expect(form.getByRole('textbox', { name: '경로' })).toHaveValue('/srv/app-feat');
  await form.getByRole('button', { name: '만들기', exact: true }).click();
  await expect
    .poll(() => actions(page))
    .toEqual([{ kind: 'worktreeAdd', path: '/srv/app-feat', branch: 'feat', create: false }]);
  await expect(page.locator('.git-view-error')).toContainText(
    '그 경로에 이미 파일이나 폴더가 있습니다. /srv/app-feat',
  );
  expect((await state(page)).linked).toEqual([]);

  // The checked-out branch gets a new branch from its commit instead.
  await page.locator('.git-view-branch').click({ button: 'right' });
  await choose(page, '새 작업 트리…');
  await expect(
    dialog(page, '새 작업 트리').getByRole('radio', { name: '새 브랜치(현재 커밋에서)' }),
  ).toBeChecked();
});

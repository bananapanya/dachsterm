import { expect, test, type Page } from '@playwright/test';
import type { GitGraphResult } from '../../src/features/git/commitGraphModel';
import type { RemoteList } from '../../src/features/git/gitRemote';
import type { GitViewResult } from '../../src/features/git/gitViewModel';
import type {} from './fixtures/git-view';
import { windowsUserAgent } from './helpers';

// GV.7: remotes, publishing a branch, sync, and a folder that is not a repository yet.
const graph: GitGraphResult = { kind: 'graph', hasMore: false, commits: [] };
const repo = (over: Partial<Extract<GitViewResult, { kind: 'repo' }>> = {}): GitViewResult => ({
  kind: 'repo',
  root: '/srv/app',
  branch: 'main',
  oid: 'a'.repeat(40),
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  truncated: false,
  entries: [],
  ...over,
});
const remotes = (...names: string[]): RemoteList => ({
  truncated: false,
  remotes: names.map((name) => ({
    name,
    fetchUrl: `git@example.invalid:team/${name}.git`,
    pushUrls: [],
    hidden: false,
  })),
});

type Setup = Partial<Omit<Window['__gitView'], 'calls' | 'reviewed' | 'sent' | 'opens'>>;
async function open(page: Page, setup: Setup = {}) {
  await page.addInitScript(
    (value) => {
      window.__gitView = value as typeof window.__gitView;
    },
    {
      result: repo(),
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
      ...setup,
    } satisfies Window['__gitView'],
  );
  await page.goto('/tests/ui/fixtures/git-view.html');
}
const state = (page: Page) => page.evaluate(() => window.__gitView);
const actions = async (page: Page) =>
  (await state(page)).calls.filter((c) => c.command === 'git_apply').map((c) => c.args);
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const choose = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true }).click();
const more = async (page: Page, item: string) => {
  await page.getByRole('button', { name: 'Git 더 보기' }).click();
  await choose(page, item);
};
const typed = async (page: Page, line: string) => {
  // Nothing in this fixture reports the terminal, so typing is asked first.
  const ask = dialog(page, '터미널에 입력');
  await expect(ask.locator('pre')).toHaveText(line);
  await ask.getByRole('button', { name: '입력', exact: true }).click();
  await expect.poll(async () => (await state(page)).sent.at(-1)).toBe(`${line}\r`);
};

test('remotes are listed with secrets hidden, added after a URL check and deleted after asking', async ({
  page,
}) => {
  await open(page, {
    remotes: {
      truncated: false,
      remotes: [
        {
          name: 'origin',
          fetchUrl: 'git@example.invalid:team/app.git',
          pushUrls: ['ssh://git@example.invalid/push.git'],
          hidden: false,
        },
        {
          name: 'old',
          fetchUrl: 'https://u:***@example.invalid/app.git',
          pushUrls: [],
          hidden: true,
        },
      ],
    },
  });
  await more(page, '원격 관리…');
  const manage = dialog(page, '원격 관리');
  const list = manage.getByRole('list', { name: '원격' });
  await expect(list.getByRole('button')).toHaveCount(2);
  const origin = list.getByRole('button', { name: 'origin 원격 작업' });
  await expect(origin).toContainText('git@example.invalid:team/app.git');
  await expect(origin).toContainText('push: ssh://git@example.invalid/push.git');
  const old = list.getByRole('button', { name: 'old 원격 작업' });
  await expect(old).toContainText('https://u:***@example.invalid/app.git');
  await expect(old).toContainText('가려서');

  // A URL with a password stays in the form with the reason, and nothing runs.
  await manage.getByRole('button', { name: '원격 추가…' }).click();
  const add = dialog(page, '원격 추가');
  await add.getByRole('textbox', { name: '이름' }).fill('backup');
  const url = add.getByRole('textbox', { name: 'URL' });
  await url.fill('https://me:hunter2@example.invalid/app.git');
  await add.getByRole('button', { name: '추가', exact: true }).click();
  await expect(add.getByRole('alert')).toContainText('비밀번호나 토큰');
  await url.fill('https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/o/r.git');
  await add.getByRole('button', { name: '추가', exact: true }).click();
  await expect(add.getByRole('alert')).toContainText('비밀번호나 토큰');
  await url.fill('ext::sh -c id');
  await add.getByRole('button', { name: '추가', exact: true }).click();
  await expect(add.getByRole('alert')).toContainText('ext::');
  expect(await actions(page)).toEqual([]);
  await url.fill('git@example.invalid:team/backup.git');
  await add.getByRole('button', { name: '추가', exact: true }).click();
  await expect
    .poll(async () => (await actions(page)).at(-1))
    .toEqual({
      source: { kind: 'ssh', connectionId: 'c1' },
      root: '/srv/app',
      action: { kind: 'remoteAdd', name: 'backup', url: 'git@example.invalid:team/backup.git' },
    });

  // Back on the list: a hidden URL is not offered for editing, and delete starts on Cancel.
  await old.click({ button: 'right' });
  await choose(page, 'URL 바꾸기…');
  const change = dialog(page, 'old URL 바꾸기');
  await expect(change.getByRole('textbox', { name: 'URL' })).toHaveValue('');
  await change.getByRole('button', { name: '취소', exact: true }).click();
  await old.click({ button: 'right' });
  await choose(page, '삭제…');
  const remove = dialog(page, '원격 삭제');
  await expect(remove).toContainText('old');
  await expect(remove.getByRole('button', { name: '취소', exact: true })).toBeFocused();
  await remove.getByRole('button', { name: '삭제', exact: true }).click();
  await expect
    .poll(async () => (await actions(page)).at(-1)?.action)
    .toEqual({ kind: 'remoteRemove', name: 'old' });
  await expect(manage).toBeVisible();
});

test('push on a branch without an upstream publishes it', async ({ page }) => {
  await open(page, { result: repo({ branch: 'feat/x', upstream: null }), remotes: remotes('up') });
  await more(page, 'push');
  await typed(page, 'git push -u up feat/x');
});

test('with several remotes the branch is published where the user chooses', async ({ page }) => {
  await open(page, {
    result: repo({ branch: 'feat/x', upstream: null }),
    remotes: remotes('backup', 'origin'),
  });
  // The graph's push button does the same as the menu's.
  await page.getByRole('button', { name: 'push', exact: true }).click();
  const publish = dialog(page, '브랜치 게시');
  await expect(publish.getByRole('radio', { name: 'origin' })).toBeChecked();
  await expect(publish.locator('pre')).toHaveText('git push -u origin feat/x');
  await publish.getByRole('radio', { name: 'backup' }).check();
  await expect(publish.locator('pre')).toHaveText('git push -u backup feat/x');
  await publish.getByRole('button', { name: '게시', exact: true }).click();
  await typed(page, 'git push -u backup feat/x');
});

test('without a remote, push leads to adding one; with an upstream it is a plain push', async ({
  page,
}) => {
  await open(page, { result: repo({ branch: 'feat/x', upstream: null }) });
  await more(page, 'push');
  const manage = dialog(page, '원격 관리');
  await expect(manage.getByRole('note')).toContainText('feat/x');
  await expect(manage).toContainText('원격이 없습니다.');
  await manage.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Git 더 보기' })).toBeVisible();
  await page.evaluate(() => {
    window.__gitView.result = {
      ...(window.__gitView.result as object),
      upstream: 'origin/feat/x',
    } as typeof window.__gitView.result;
  });
  await page.getByRole('button', { name: 'Git 새로 고침' }).click();
  await more(page, 'push');
  await typed(page, 'git push');
});

test('sync pulls then pushes, joined for the shell of the tab', async ({ page }) => {
  await open(page);
  await more(page, '동기화 (pull 뒤 push)');
  await typed(page, 'git pull && git push');
});

test.describe('on Windows', () => {
  test.use({ userAgent: windowsUserAgent });
  test('sync in Windows PowerShell does not use &&', async ({ page }) => {
    await open(page, {
      tab: 'local',
      localTarget: { id: 'powershell', kind: 'shell' },
      directory: 'C:\\work\\app',
      result: repo({ root: 'C:/work/app' }),
    });
    await more(page, '동기화 (pull 뒤 push)');
    await typed(page, 'git pull; if ($?) { git push }');
  });
});

test('sync waits for an upstream', async ({ page }) => {
  await open(page, { result: repo({ upstream: null }) });
  await page.getByRole('button', { name: 'Git 더 보기' }).click();
  await expect(page.getByRole('menuitem', { name: /^동기화/ })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: /^동기화/ })).toContainText('추적 브랜치');
});

test('a folder without a repository can make one or clone one', async ({ page }) => {
  await open(page, {
    directory: '/srv/work',
    result: { kind: 'notRepo', detail: '' },
    views: { '/srv/work/app': repo({ root: '/srv/work/app' }) },
  });
  await expect(page.getByText('Git 저장소가 아닙니다')).toBeVisible();
  await page.getByRole('button', { name: '저장소 만들기' }).click();
  const init = dialog(page, '저장소 만들기');
  await expect(init).toContainText('/srv/work');
  await init.getByRole('button', { name: '만들기', exact: true }).click();
  await expect
    .poll(async () => (await actions(page)).at(-1))
    .toEqual({
      source: { kind: 'ssh', connectionId: 'c1' },
      root: '/srv/work',
      action: { kind: 'init' },
    });

  await page.getByRole('button', { name: '복제…' }).click();
  const clone = dialog(page, '저장소 복제');
  const url = clone.getByRole('textbox', { name: 'URL' });
  await url.fill('https://u:pw@example.invalid/team/app.git');
  await expect(clone.getByRole('textbox', { name: '폴더 이름' })).toHaveValue('app');
  await clone.getByRole('button', { name: '복제', exact: true }).click();
  await expect(clone.getByRole('alert')).toContainText('비밀번호나 토큰');
  await url.fill('https://example.invalid/team/app.git');
  await expect(clone.locator('pre')).toHaveText(
    'git clone https://example.invalid/team/app.git /srv/work/app',
  );
  await clone.getByRole('button', { name: '복제', exact: true }).click();
  await typed(page, 'git clone https://example.invalid/team/app.git /srv/work/app');
  expect((await state(page)).addressed).toEqual([]);

  // Nothing here reports the prompt, so the view's next listing is when it looks, once.
  await page.getByRole('button', { name: 'Git 새로 고침' }).click();
  await expect.poll(async () => (await state(page)).addressed).toEqual(['/srv/work/app']);
});

test('a clone that made no repository leaves the file view where it is', async ({ page }) => {
  await open(page, { directory: '/srv/work', result: { kind: 'notRepo', detail: '' } });
  await page.getByRole('button', { name: '복제…' }).click();
  const clone = dialog(page, '저장소 복제');
  await clone.getByRole('textbox', { name: 'URL' }).fill('git@example.invalid:team/tool.git');
  await clone.getByRole('textbox', { name: '폴더 이름' }).fill('my tool');
  await clone.getByRole('button', { name: '복제', exact: true }).click();
  await typed(page, "git clone git@example.invalid:team/tool.git '/srv/work/my tool'");
  await page.getByRole('button', { name: 'Git 새로 고침' }).click();
  await expect
    .poll(async () =>
      (await state(page)).calls.some(
        (c) => c.command === 'git_view' && c.args.folder === '/srv/work/my tool',
      ),
    )
    .toBe(true);
  expect((await state(page)).addressed).toEqual([]);
});

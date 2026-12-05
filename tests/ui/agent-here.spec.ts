import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/agent-here';

type Setup = {
  agent: 'claude' | 'codex';
  remote: boolean;
  folder?: string;
  favorite?: Window['__favorite'];
  fail?: string;
};

async function open(page: Page, { agent, remote, folder, favorite, fail }: Setup) {
  await page.addInitScript(
    ({ agent, remote, folder, favorite, fail }) => {
      window.__agent = agent;
      window.__remote = remote;
      window.__folder = folder ?? undefined;
      window.__favorite = favorite ?? undefined;
      window.__fail = fail;
    },
    { agent, remote, folder: folder ?? null, favorite: favorite ?? null, fail: fail ?? null },
  );
  await page.goto('/tests/ui/fixtures/agent-here.html');
}
const started = (page: Page) => page.evaluate(() => window.__started);

test('a server tab starts in its folder with one Enter, and remembers the mode', async ({
  page,
}) => {
  await open(page, { agent: 'claude', remote: true, folder: '/srv/my app' });
  const dialog = page.getByRole('dialog', { name: 'Claude Code 시작', exact: true });
  await expect(dialog.getByRole('textbox', { name: '폴더' })).toHaveValue('/srv/my app');
  await expect(dialog.getByLabel('입력할 줄')).toHaveText("cd '/srv/my app' && claude");
  await dialog.getByLabel('모드').selectOption('skip');
  await expect(dialog.getByLabel('입력할 줄')).toHaveText(
    "cd '/srv/my app' && claude --dangerously-skip-permissions",
  );
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByRole('button', { name: '시작', exact: true }).focus();
  await page.keyboard.press('Enter');
  expect(await started(page)).toMatchObject({
    command: 'claude --dangerously-skip-permissions',
    folder: '/srv/my app',
    favorite: null,
  });

  // The next start offers the same mode, with Start focused so Enter runs it.
  await page.reload();
  await expect(dialog.getByLabel('모드')).toHaveValue('skip');
  await expect(dialog.getByRole('button', { name: '시작', exact: true })).toBeFocused();
});

test('a server folder must be absolute', async ({ page }) => {
  await open(page, { agent: 'codex', remote: true, folder: '/srv/app' });
  const dialog = page.getByRole('dialog', { name: 'Codex 시작', exact: true });
  const folder = dialog.getByRole('textbox', { name: '폴더' });
  await folder.fill('srv/app');
  await expect(folder).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByRole('button', { name: '시작', exact: true })).toBeDisabled();
});

test("a folder this PC's shell has not reported is typed, and only the command is typed", async ({
  page,
}) => {
  await open(page, { agent: 'codex', remote: false });
  const dialog = page.getByRole('dialog', { name: 'Codex 시작', exact: true });
  const folder = dialog.getByRole('textbox', { name: '폴더' });
  await expect(folder).toBeFocused();
  await expect(folder).toHaveAttribute('placeholder', '비우면 홈 폴더');
  await folder.fill('C:\\work\\app');
  await dialog.getByLabel('시작 방식').selectOption('continue');
  await expect(dialog.getByLabel('입력할 줄')).toHaveText('codex resume --last');
  await page.keyboard.press('Enter');
  expect(await started(page)).toMatchObject({
    command: 'codex resume --last',
    folder: 'C:\\work\\app',
  });
});

test('a start can be kept as a folder favorite, named after its folder unless typed', async ({
  page,
}) => {
  await open(page, {
    agent: 'claude',
    remote: true,
    folder: '/srv/my app',
    favorite: { kind: 'offer' },
  });
  const dialog = page.getByRole('dialog', { name: 'Claude Code 시작', exact: true });
  const name = dialog.getByRole('textbox', { name: '즐겨찾기 이름' });
  await expect(name).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: /즐겨찾기에 추가/ }).check();
  await expect(name).toHaveAttribute('placeholder', 'my app');
  await dialog.getByRole('button', { name: '시작', exact: true }).click();
  expect(await started(page)).toMatchObject({
    command: 'claude',
    folder: '/srv/my app',
    choice: { program: 'claude', mode: 'default', start: 'new' },
    favorite: 'my app',
  });
  await name.fill('API 서버');
  await dialog.getByRole('button', { name: '시작', exact: true }).click();
  expect((await started(page))?.favorite).toBe('API 서버');
});

test('a tab whose place cannot be kept offers no favorite', async ({ page }) => {
  await open(page, { agent: 'codex', remote: false, folder: 'C:\\work' });
  await expect(
    page.getByRole('dialog').getByRole('checkbox', { name: /즐겨찾기에 추가/ }),
  ).toHaveCount(0);
});

test('editing a favorite saves without starting, and stays open on a refusal', async ({ page }) => {
  await open(page, {
    agent: 'codex',
    remote: false,
    folder: 'D:\\proj\\web',
    favorite: {
      kind: 'edit',
      name: 'web',
      choice: { program: 'codex', mode: 'auto', start: 'continue' },
    },
    fail: '즐겨찾기를 저장하지 못했습니다.',
  });
  const dialog = page.getByRole('dialog', { name: 'Codex 즐겨찾기 수정', exact: true });
  await expect(dialog.getByLabel('모드')).toHaveValue('auto');
  await expect(dialog.getByLabel('시작 방식')).toHaveValue('continue');
  await expect(dialog.getByRole('checkbox', { name: /즐겨찾기에 추가/ })).toHaveCount(0);
  const name = dialog.getByRole('textbox', { name: '즐겨찾기 이름' });
  await expect(name).toHaveValue('web');
  await name.fill('');
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  expect((await started(page))?.favorite).toBe('web');
  await expect(dialog.getByRole('alert')).toHaveText('즐겨찾기를 저장하지 못했습니다.');
  expect(await page.evaluate(() => window.__closed)).toBe(false);
});

test('joining the agent channel is a choice kept for each agent, off for a tmux session', async ({
  page,
}) => {
  await open(page, { agent: 'codex', remote: false, folder: 'C:\\work' });
  const dialog = page.getByRole('dialog', { name: 'Codex 시작', exact: true });
  const join = dialog.getByRole('checkbox', { name: '에이전트 채널 참여' });
  await expect(join).not.toBeChecked();
  await join.check();
  await expect(dialog.getByText(/peers·send·inbox/)).toBeVisible();
  // The line shown stays the agent's own: the channel's options are added when it starts.
  await expect(dialog.getByLabel('입력할 줄')).toHaveText('codex');
  await dialog.getByRole('button', { name: '시작', exact: true }).click();
  expect((await started(page))?.choice).toMatchObject({ program: 'codex', channel: true });
  await page.reload();
  await expect(join).toBeChecked();
  await page.evaluate(() => localStorage.setItem('dachsterm.agentHere', '{}'));
  await page.reload();
  await expect(join).not.toBeChecked();

  await page.evaluate(() =>
    localStorage.setItem('dachsterm.agentHere', '{"codex":{"channel":true}}'),
  );
  await page.addInitScript(() => (window.__channelBlocked = 'tmux 세션은 참여하지 않습니다.'));
  await page.reload();
  await expect(join).toBeDisabled();
  await expect(join).not.toBeChecked();
  await expect(dialog.getByText('tmux 세션은 참여하지 않습니다.')).toBeVisible();
  await dialog.getByRole('button', { name: '시작', exact: true }).click();
  expect((await started(page))?.choice.channel).toBeUndefined();
});

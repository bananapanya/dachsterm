import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/agent-here';

type Setup = { agent: 'claude' | 'codex'; remote: boolean; folder?: string };

async function open(page: Page, { agent, remote, folder }: Setup) {
  await page.addInitScript(
    ({ agent, remote, folder }) => {
      window.__agent = agent;
      window.__remote = remote;
      window.__folder = folder ?? undefined;
    },
    { agent, remote, folder: folder ?? null },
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
  expect(await started(page)).toEqual({
    command: 'claude --dangerously-skip-permissions',
    folder: '/srv/my app',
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
  expect(await started(page)).toEqual({ command: 'codex resume --last', folder: 'C:\\work\\app' });
});

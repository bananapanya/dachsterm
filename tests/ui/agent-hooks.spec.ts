import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/agent-hooks';
import { windowsUserAgent } from './helpers';

async function open(page: Page) {
  await page.goto('/tests/ui/fixtures/agent-hooks.html');
  await expect(page.getByRole('tab', { name: 'Ubuntu' })).toBeVisible();
}
const calls = (page: Page) => page.evaluate(() => window.__hooks.calls);
const machinesList = (page: Page) =>
  page.getByRole('list', { name: '에이전트 상태 훅을 설정한 기계', exact: true });

test('the tab menu sets the hooks up on the machine of the tab', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: 'Ubuntu' }).click({ button: 'right' });
  await page
    .getByRole('menu', { name: '탭 메뉴' })
    .getByRole('menuitem', { name: '에이전트 상태 표시 설정…' })
    .click();
  const dialog = page.getByRole('dialog', { name: '에이전트 상태 표시 설정', exact: true });
  await expect(dialog).toContainText('Ubuntu');
  await expect(dialog.getByRole('status')).toHaveText('지금 설정되어 있지 않습니다.');
  await expect(dialog).toContainText('/home/me/.claude/settings.json');
  await expect(dialog).toContainText('SessionStart, UserPromptSubmit, Stop');
  // Only what applies to what it found: nothing to remove yet.
  await expect(dialog.getByRole('button', { name: '해제', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: '설정', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('설정했습니다.');
  expect(await calls(page)).toContainEqual({
    command: 'agent_hooks_install',
    machine: 'wsl:Ubuntu',
  });
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('the terminal settings list the set-up machines, and remove from one', async ({ page }) => {
  await open(page);
  const list = machinesList(page);
  // This PC has this version's hooks, the server older ones; the WSL distribution has none.
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('listitem').nth(0)).toContainText('이 PC');
  await expect(list.getByRole('listitem').nth(1)).toContainText('web');
  await expect(list.getByRole('listitem').nth(1)).toContainText('이전 버전의 훅');

  await list.getByRole('listitem').nth(1).getByRole('button', { name: '해제' }).click();
  const dialog = page.getByRole('dialog', { name: '에이전트 상태 표시 설정', exact: true });
  await expect(dialog).toContainText('web');
  // Older hooks can be replaced as well as removed.
  await expect(dialog.getByRole('button', { name: '다시 설정', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '해제', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('해제했습니다.');
  await dialog.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  expect(await calls(page)).toContainEqual({ command: 'agent_hooks_uninstall', machine: 'ssh:c1' });
});

test.describe('on Windows', () => {
  test.use({ userAgent: windowsUserAgent });
  test('the copy examples stay folded until opened, then show each form', async ({ page }) => {
    await open(page);
    const examples = page.locator('details.agent-hook-guide');
    await expect(examples).not.toHaveAttribute('open');
    expect((await calls(page)).map((c) => c.command)).not.toContain('agent_hooks_launch');
    await examples.locator('summary').click();
    await expect(examples.locator('pre').first()).toContainText('sh-form');
    await expect(
      examples.getByRole('button', { name: 'macOS·Linux·WSL·서버(sh) 훅 복사' }),
    ).toBeVisible();
    // Not on a Mac, so the Windows form is offered too.
    await expect(
      examples.getByRole('button', { name: 'Windows(PowerShell) 훅 복사' }),
    ).toBeVisible();
    await expect(examples).toContainText('ps-form');
    await expect(examples).toContainText('allow-passthrough');
  });
});

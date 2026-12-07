import { expect, test, type Page } from '@playwright/test';
import type { LastWorkFixture } from './fixtures/last-work';

async function show(page: Page, fixture: LastWorkFixture) {
  await page.addInitScript((value) => {
    window.__lastWork = value;
  }, fixture);
  await page.goto('/tests/ui/fixtures/last-work.html');
}
const calls = (page: Page) => page.evaluate(() => window.__lastWorkCalls);

test.describe('the last work on the start screen', () => {
  test('offers it as a card with its tabs and agents, and opens it on request', async ({
    page,
  }) => {
    await show(page, { tabs: 3, agents: 1, stalled: false, openable: true });
    const card = page.getByRole('region', { name: '지난 작업' });
    await expect(card).toContainText('지난번에 열려 있던 창과 탭을');
    // A card on the start screen, never a window in the way.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await card.getByRole('button', { name: '지난 작업 복원(탭 3개, 에이전트 1개)' }).click();
    expect(await calls(page)).toEqual(['open']);
  });

  test('says why it did not open by itself, and goes away when declined', async ({ page }) => {
    await show(page, { tabs: 2, agents: 0, stalled: true, openable: true });
    const card = page.getByRole('region', { name: '지난 작업' });
    await expect(card.getByRole('status')).toHaveText(
      '지난 두 번의 시작에서 복원을 끝내지 못해 바로 열지 않았습니다.',
    );
    await card.getByRole('button', { name: '열지 않음' }).click();
    await expect(card).toHaveCount(0);
    expect(await calls(page)).toEqual(['dismiss']);
  });

  test('tells a problem instead of offering to open', async ({ page }) => {
    await show(page, {
      tabs: 0,
      agents: 0,
      stalled: false,
      problem: "작업 공간 '지난 작업'의 데이터가 손상되었습니다.",
      openable: false,
    });
    const card = page.getByRole('region', { name: '지난 작업' });
    await expect(card.getByRole('alert')).toContainText('지난 작업을 열지 못했습니다');
    await expect(card.getByRole('button', { name: /복원/ })).toHaveCount(0);
  });

  test('lists the connections used last, and opens one with a click', async ({ page }) => {
    await show(page, { tabs: 1, agents: 0, stalled: false, openable: true });
    const recent = page.getByRole('navigation', { name: '최근 연결' }).getByRole('button');
    await expect(recent).toHaveText([/최근 서버new\.test:22/, /예전 서버old\.test:22/]);
    await recent.first().click();
    expect(await calls(page)).toEqual(['new']);
  });
});

test('settings → general sets the start and agents, kept for the next start', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '설정', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '설정', exact: true });
  await settings.getByRole('tab', { name: '일반', exact: true }).click();
  const start = settings.getByRole('combobox', { name: '시작할 때 지난 작업' });
  const agents = settings.getByRole('checkbox', { name: '에이전트 이어 하기' });
  await expect(start).toHaveValue('restore');
  await expect(agents).toBeChecked();
  await start.selectOption('ask');
  await agents.uncheck();
  expect(
    await page.evaluate(() => [
      localStorage.getItem('dachsterm.lastWork.start'),
      localStorage.getItem('dachsterm.lastWork.agents'),
    ]),
  ).toEqual(['ask', 'false']);
  await start.selectOption('off');
  await expect(agents).toBeDisabled();
  await page.reload();
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await settings.getByRole('tab', { name: '일반', exact: true }).click();
  await expect(start).toHaveValue('off');
  // An unknown saved value reads as the default.
  await page.evaluate(() => localStorage.setItem('dachsterm.lastWork.start', 'sometimes'));
  await page.reload();
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await settings.getByRole('tab', { name: '일반', exact: true }).click();
  await expect(start).toHaveValue('restore');
});

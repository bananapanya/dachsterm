import { expect, test } from '@playwright/test';

test('the start page lists the ways in with their keys and runs them', async ({ page }) => {
  await page.goto('/');
  const start = page.getByRole('navigation', { name: '시작', exact: true });
  await expect(start.getByRole('button')).toHaveCount(6);
  for (const row of await start.getByRole('button').all())
    await expect(row.locator('kbd').last()).toBeVisible();
  for (const [row, dialog] of [
    ['통합 검색', '통합 검색'],
    ['새 연결', '새 연결'],
    ['로컬 터미널 열기', '로컬 터미널 열기'],
  ]) {
    await start.getByRole('button', { name: row }).click();
    await expect(page.getByRole('dialog', { name: dialog, exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  // The chat popover closes on a press outside it, which this click also is.
  await start.getByRole('button', { name: '에이전트 채팅' }).click();
  await expect(page.getByRole('region', { name: '에이전트 채팅', exact: true })).toBeVisible();

  // With no connection used yet, the keys to know take the recent list's place.
  await expect(page.getByRole('heading', { name: '작업 중 단축키' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '최근 연결' })).toHaveCount(0);

  await page
    .getByRole('navigation', { name: '도구', exact: true })
    .getByRole('button', { name: '포트 개통' })
    .click();
  await expect(page.getByRole('tab', { name: '포트 개통', exact: true })).toBeVisible();
});

test('a large window centers the start page and a small one starts at its top', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1630, height: 1250 });
  await page.goto('/');
  const gaps = () =>
    page.locator('.welcome').evaluate((frame) => {
      const outer = frame.getBoundingClientRect();
      const inner = frame.querySelector('.welcome-page')!.getBoundingClientRect();
      return {
        x: inner.left - outer.left - (outer.right - inner.right),
        y: inner.top - outer.top - (outer.bottom - inner.bottom),
        top: inner.top - outer.top,
        wide: frame.scrollWidth - frame.clientWidth,
      };
    });
  const large = await gaps();
  expect(Math.abs(large.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(large.y)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 560, height: 480 });
  await expect.poll(async () => (await gaps()).top).toBe(0);
  expect((await gaps()).wide).toBeLessThanOrEqual(0);
});

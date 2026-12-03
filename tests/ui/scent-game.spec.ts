import { expect, test } from '@playwright/test';
import { openGame } from './helpers';

for (const width of [1280, 360]) {
  test(`treat trail steering, records and explicit resume at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.goto('/');
    await openGame(page, '닥스의 간식 골목');
    const panel = page.getByRole('tabpanel', { name: '닥스의 간식 골목', exact: true });
    const board = panel.getByRole('group', { name: '간식 골목 미로' });
    await expect(panel.getByRole('heading', { name: '아침 빵집' })).toBeVisible();
    await expect(panel.getByRole('progressbar')).toHaveJSProperty('value', 0);
    await panel.getByRole('button', { name: '산책 시작' }).click();
    await expect(board).toBeFocused();
    await expect
      .poll(async () => Number(await panel.getByTestId('game-score').textContent()))
      .toBeGreaterThan(0);
    await page.keyboard.press('a');
    await page.keyboard.press('p');
    await expect(panel.getByRole('status')).toHaveText('일시정지');
    const score = await panel.getByTestId('game-score').textContent();
    await page.keyboard.press('ArrowRight');
    await expect(panel.getByTestId('game-score')).toHaveText(score!);
    await panel.getByRole('button', { name: '계속하기' }).click();
    await expect(board).toBeFocused();
    await openGame(page, '스네이크');
    await openGame(page, '닥스의 간식 골목');
    await expect(panel.getByRole('button', { name: '계속하기' })).toBeVisible();
    await panel.getByRole('button', { name: '다시 시작' }).click();
    await expect(panel.getByTestId('game-score')).toHaveText('00000');
    expect(
      await page.evaluate(() => Number(localStorage.getItem('dachsterm.games.v1.scent'))),
    ).toBeGreaterThan(0);
    expect(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    await page.screenshot({ path: `test-results/scent-${width}.png` });
  });
}

test('English postcard and sound setting survive reopening', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('dachsterm.locale', 'en');
    localStorage.setItem('dachsterm.games.scent.stage', '2');
  });
  await page.goto('/');
  await page.locator('.toolbar-menu > summary').filter({ hasText: 'Tools' }).click();
  await page.getByRole('button', { name: 'Dachs’ Treat Trail', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Morning Bakery' })).toBeVisible();
  const departure = page.getByRole('combobox', { name: 'Starting district' });
  await expect(departure.getByRole('option')).toHaveCount(3);
  await departure.selectOption('2');
  await expect(page.getByRole('heading', { name: 'Sunset Market' })).toBeVisible();
  await page.getByRole('button', { name: 'Sound off' }).click();
  await expect(page.getByRole('button', { name: 'Sound on' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.reload();
  await page.locator('.toolbar-menu > summary').filter({ hasText: 'Tools' }).click();
  await page.getByRole('button', { name: 'Dachs’ Treat Trail', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sound on' })).toBeVisible();
});

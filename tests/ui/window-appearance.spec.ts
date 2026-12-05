import { test, expect } from '@playwright/test';
import { openPreview } from './helpers';

test('glass and background transparency are independent across windows and restarts', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await openPreview(page);
  const detached = await context.newPage();
  await detached.goto('/?detached=test');
  const toolbar = detached.locator('.toolbar');
  await page.getByRole('button', { name: '설정', exact: true }).click();
  const glass = page.getByRole('checkbox', { name: '리퀴드 글라스 효과' });
  const slider = page.getByRole('slider', { name: /배경 투명도/ });
  await expect(glass).not.toBeChecked();
  await expect(slider).toHaveValue('0');
  await slider.focus();
  await slider.press('ArrowRight');
  await expect
    .poll(() => toolbar.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toMatch(/, 0\.9[89]/);
  await expect(detached.locator('html')).toHaveAttribute('data-glass', 'false');
  await glass.check();
  await page.getByRole('radio', { name: 'Studio Pink', exact: true }).check();
  await expect(detached.locator('html')).toHaveAttribute('data-glass', 'true');
  await expect(detached.locator('html')).toHaveAttribute('data-theme', 'studio-pink');
  await expect(slider).toHaveValue('1');
  await detached.reload();
  await expect(detached.locator('html')).toHaveAttribute('data-glass', 'true');
  await expect
    .poll(() => toolbar.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toMatch(/, 0\.9[89]/);
  await slider.press('Home');
  await expect(detached.locator('html')).toHaveAttribute('data-glass', 'true');
  await expect
    .poll(() => toolbar.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toMatch(/^rgb\(/);
  await glass.uncheck();
  await slider.press('End');
  await expect(detached.locator('html')).toHaveAttribute('data-glass', 'false');
  await expect
    .poll(() => toolbar.evaluate((el) => getComputedStyle(el).backgroundColor))
    .toMatch(/, 0\)$/);
  await expect(page.locator('.preview-wrap')).toHaveCSS('background-color', /, 0\)$/);
});

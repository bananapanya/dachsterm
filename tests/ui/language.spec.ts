import { expect, test } from '@playwright/test';

test('language changes persist and reach another open window', async ({ page, context }) => {
  await page.goto('/');
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByRole('searchbox', { name: '세션 검색' })).toBeVisible();
  await page.getByRole('button', { name: '설정', exact: true }).click();
  await page.getByRole('tab', { name: '언어', exact: true }).click();
  await page.getByRole('combobox', { name: '언어', exact: true }).selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(other.getByRole('searchbox', { name: 'Search sessions' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('searchbox', { name: 'Search sessions' })).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ko');
  await expect(other.locator('html')).toHaveAttribute('lang', 'ko');
});

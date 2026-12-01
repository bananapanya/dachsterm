import { openNewConnection } from './helpers';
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

test('open forms and game controls follow the language without losing user input', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await openNewConnection(page);
  const form = page.getByRole('dialog');
  await form.getByLabel('이름', { exact: true }).fill('개발 서버');
  const settings = await context.newPage();
  await settings.goto('/');
  await settings.getByRole('button', { name: '설정', exact: true }).click();
  await settings.getByRole('tab', { name: '언어', exact: true }).click();
  const language = settings.getByRole('combobox');
  await language.selectOption('en');
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('개발 서버');
  await form.locator('summary', { hasText: 'Advanced options' }).click();
  await expect(form.getByLabel('Terminal encoding')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('details.toolbar-menu summary', { hasText: 'Tools' }).click();
  await page
    .getByRole('navigation', { name: 'Games', exact: true })
    .getByRole('button', { name: 'Snake', exact: true })
    .click();
  await page.getByRole('button', { name: 'Start game', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Snake board' })).toBeVisible();
  await language.selectOption('ko');
  await expect(page.getByRole('group', { name: '스네이크 게임판' })).toBeVisible();
});

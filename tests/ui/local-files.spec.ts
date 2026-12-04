import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/local-files';

// A row's name is both laid out (stem and type apart) and spoken whole, so its text is not unique.
const row = (page: Page, name: string) => page.locator(`.file-row[data-file-name="${name}"]`);

test('a local folder offers what the app adds for folders, and a file does not', async ({
  page,
}) => {
  await page.goto('/tests/ui/fixtures/local-files.html');
  await row(page, 'project').click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: '여기서 채팅 열기' })).toBeVisible();
  await menu.getByRole('menuitem', { name: '여기서 채팅 열기' }).click();
  expect(await page.evaluate(() => window.__chatHere)).toEqual(['/home/u/project']);

  await row(page, 'notes.txt').click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '여기서 채팅 열기' })).toHaveCount(0);
});

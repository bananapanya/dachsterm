import { expect, type Page } from '@playwright/test';
import type {} from './fixtures/connection-enter';

/**
 * Enter on a session opens the dialog for its unsaved secret. The same key press must not reach
 * the dialog's field, which used to send an empty Passphrase and fail the connection at once.
 * Run in Chromium and in WebKit, the engines of the Windows and macOS views.
 */
export async function enterAsksForTheSecret({ page }: { page: Page }) {
  await page.goto('/tests/ui/fixtures/connection-enter.html');
  const row = page.getByRole('button', { name: /키 세션/ });
  await row.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '키 세션 인증', exact: true });
  await expect(dialog).toBeVisible();
  const field = dialog.getByLabel('Passphrase (없으면 비워 두세요)');
  await expect(field).toBeFocused();
  expect(await page.evaluate(() => window.__connectionEnter.connects)).toEqual([]);
  await field.fill('typed');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.__connectionEnter.connects)).toEqual([{ typed: true }]);
}

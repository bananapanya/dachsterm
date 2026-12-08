import { expect, test } from '@playwright/test';
import type {} from './fixtures/terminal-pane';

test('an Escape that gave the terminal the focus does not reach the shell', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/terminal-pane.html');
  await expect(page.locator('.xterm-rows')).toBeVisible();
  const textarea = page.locator('.xterm-helper-textarea');
  await textarea.focus();
  // In the macOS app the Escape that closes a search is followed by its keypress here. Browsers
  // driven by a test send none, so this plays it.
  await textarea.evaluate((element) => {
    const init = { key: 'Escape', keyCode: 27, charCode: 27, bubbles: true, cancelable: true };
    element.dispatchEvent(new KeyboardEvent('keypress', init));
  });
  // The terminal's own Escape is the only one sent.
  await textarea.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__terminalPane.sent)).toEqual(['\x1b']);
});

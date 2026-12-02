import { expect, test } from '@playwright/test';
import type {} from './fixtures/server-scope';

// The app's macOS view is WebKit. playwright.config.ts runs this file in WebKit, on macOS only.

test('the open marks sit on the row in a narrow sidebar in WebKit', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/server-scope.html?focus=ssh&width=200');
  const row = page.locator('.conn-tree article', { hasText: 'prod-web' });
  const name = row.locator('.profile-target');
  const marks = row.locator('.session-open-mark');
  await expect(marks).toHaveCount(3);
  const rowBox = (await row.boundingBox())!;
  const nameBox = (await name.boundingBox())!;
  for (const mark of await marks.all()) {
    const box = (await mark.boundingBox())!;
    // One line: beside the row's button, inside the row, not wrapped below it.
    expect(box.x).toBeGreaterThanOrEqual(nameBox.x + nameBox.width - 0.5);
    expect(box.x + box.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 0.5);
    expect(box.y).toBeGreaterThanOrEqual(rowBox.y - 0.5);
    expect(box.y + box.height).toBeLessThanOrEqual(rowBox.y + rowBox.height + 0.5);
  }
  // A row with nothing open keeps the old one-button layout.
  const idle = page.locator('.conn-tree article', { hasText: 'idle-box' });
  expect(await idle.evaluate((el) => getComputedStyle(el).display)).toBe('block');
  await page.screenshot({ path: 'test-results/server-scope-narrow-webkit.png' });
});

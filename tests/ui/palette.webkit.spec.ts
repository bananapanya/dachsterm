import { expect, test } from '@playwright/test';
import { openPreview } from './helpers';

// The app's macOS view is WebKit, where Command+Shift+P opens the palette.
// playwright.config.ts runs this file in WebKit, on macOS only.

test('Command+Shift+P opens the palette near the top and gives focus back in WebKit', async ({
  page,
}) => {
  await page.goto('/');
  await openPreview(page);
  const terminal = page.locator('.pane-cell.focused .xterm-helper-textarea');
  await terminal.focus();
  await page.keyboard.press('Meta+Shift+KeyP');
  const palette = page.getByRole('dialog', { name: '명령 팔레트' });
  const search = palette.getByRole('combobox', { name: '명령 팔레트 검색' });
  await expect(search).toBeFocused();
  // Near the top, not centred: the results grow downwards from the search line.
  const box = (await palette.boundingBox())!;
  const height = page.viewportSize()!.height;
  expect(box.y).toBeLessThan(height * 0.2);
  expect(box.y + box.height).toBeLessThanOrEqual(height);

  await search.fill('설정 git');
  await expect(palette.getByRole('option')).toHaveText(['설정 › Git']);
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  await expect(terminal).toBeFocused();
});

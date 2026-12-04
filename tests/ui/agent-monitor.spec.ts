import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/agent-monitor';

const open = async (page: Page, theme = 'github-dark') => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto(`/tests/ui/fixtures/agent-monitor.html?theme=${theme}`);
  await expect(page.locator('canvas')).toBeVisible();
  return errors;
};

/** Distinct colors in the canvas: a blank or single-color canvas has one or two. */
const colors = (page: Page) =>
  page.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < data.length; i += 4 * 97)
      seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return seen.size;
  });

test('draws every zone from a snapshot in light and dark themes', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  for (const theme of ['github-dark', 'pms-retro-light']) {
    const errors = await open(page, theme);
    await expect(page.locator('.sr-only')).toContainText('dachsterm-2 waiting 47%');
    await expect.poll(() => colors(page)).toBeGreaterThan(40);
    expect(errors).toEqual([]);
  }
});

test('selects with the keyboard and survives sessions leaving and a small window', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const errors = await open(page);
  await page.locator('canvas').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await page.evaluate(() => {
    const next = window.__sampleSnapshot(Date.now());
    window.__setSnapshot({ ...next, sessions: next.sessions.slice(2) });
  });
  await expect(page.locator('.sr-only')).not.toContainText('dachsterm');
  await page.evaluate(() =>
    window.__setSnapshot({ ...window.__sampleSnapshot(Date.now()), sessions: [] }),
  );
  await page.setViewportSize({ width: 420, height: 300 });
  await page.waitForTimeout(300);
  expect(errors).toEqual([]);
});

test('opens a session menu from the keyboard and from a right click', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const errors = await open(page);
  const menu = page.getByRole('menu', { name: '세션 메뉴' });
  await page.locator('canvas').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: '폴더 경로 복사' })).toBeVisible();
  // Only the last session, on the SSH server, has a tab in the fixture.
  await expect(menu.getByRole('menuitem', { name: '같은 기계의 탭으로 이동' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: '이 폴더에서 터미널 열기' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // End and Home go to the last and first session; the arrows wrap around.
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: '같은 기계의 탭으로 이동' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: '같은 기계의 탭으로 이동' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: '같은 기계의 탭으로 이동' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // The keys above work before the first frame; a click finds characters only once one is drawn.
  await expect.poll(() => colors(page)).toBeGreaterThan(40);
  // A character in the play zone, whose first one sits at an eighth of the width.
  const box = (await page.locator('canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 8 + 30, box.y + 95, { button: 'right' });
  await expect(menu.getByRole('menuitem', { name: '세션 ID 복사' })).toBeVisible();
  expect(errors).toEqual([]);
});

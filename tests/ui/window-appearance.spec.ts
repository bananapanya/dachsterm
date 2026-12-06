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
  await page.keyboard.press('Escape');
  // The sidebar's view switch, its search and the scrollbars follow the window too.
  const sidebar = page.getByRole('button', { name: '사이드바', exact: true });
  if ((await sidebar.getAttribute('aria-expanded')) !== 'true') await sidebar.click();
  await expect(page.locator('.sidebar-tabs')).toHaveCSS('background-color', /, 0\)$/);
  await expect(page.locator('.sidebar-search input')).toHaveCSS('background-color', /, 0\)$/);
  await expect(page.locator('html')).toHaveCSS('scrollbar-color', /(transparent|, 0\))$/);
  // Paint a known backdrop beneath the app, then sample a blank terminal cell. Inspecting the
  // pane alone misses opaque layers supplied by xterm between the text and the desktop.
  await page.addStyleTag({ content: 'html { background: #184268; }' });
  const screen = await page.locator('.xterm-screen').boundingBox();
  if (!screen) throw new Error('Missing terminal screen');
  const pixel = await page.screenshot({
    clip: {
      x: Math.floor(screen.x + screen.width / 2),
      y: Math.floor(screen.y + screen.height - 8),
      width: 1,
      height: 1,
    },
  });
  const painted = await page.evaluate(async (png) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const context = document.createElement('canvas').getContext('2d')!;
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(0, 0, 1, 1).data);
  }, pixel.toString('base64'));
  expect(painted).toEqual([24, 66, 104, 255]);
});

import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/terminal-pane';

/** The width of a terminal cell as a share of the font size, and how many fit across the pane. */
const cells = (page: Page) =>
  page.evaluate(() => {
    const { terminal } = window.__terminalPane.session;
    const screen = document.querySelector('.xterm-screen')!;
    return {
      ratio: screen.getBoundingClientRect().width / terminal.cols / terminal.options.fontSize!,
      cols: terminal.cols,
    };
  });
const ratio = async (page: Page) => (await cells(page)).ratio;

// The bitmap face is half an em wide. Every system monospace font is wider.
const pixelCell = 0.5;

test('a pixel theme saved before starting measures the terminal with its own face', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('dachsterm.theme', 'pixel-dark'));
  await page.goto('/tests/ui/fixtures/terminal-pane.html');
  await expect(page.locator('.xterm-rows')).toBeVisible();
  // The terminal is created before the font file arrives and first measures the fallback.
  await expect.poll(() => ratio(page)).toBeCloseTo(pixelCell, 2);
  await expect(page.locator('body')).toHaveCSS('font-family', /^Galmuri11/);
});

test('picking a pixel theme and leaving it again refits the open terminal', async ({ page }) => {
  await page.goto('/tests/ui/fixtures/terminal-pane.html');
  await expect(page.locator('.xterm-rows')).toBeVisible();
  // The first fit has run once the pane holds more than xterm's initial 80 columns.
  await expect.poll(async () => (await cells(page)).cols).not.toBe(80);
  const before = await cells(page);
  expect(before.ratio).toBeGreaterThan(0.55);

  await page.evaluate(() => window.__terminalPane.applyTheme('pixel-light'));
  await expect.poll(() => ratio(page)).toBeCloseTo(pixelCell, 2);
  // Narrower cells: the same pane holds more columns, so the shell is told the new size.
  await expect.poll(async () => (await cells(page)).cols).toBeGreaterThan(before.cols);

  await page.evaluate(() => window.__terminalPane.applyTheme('pms-retro-light'));
  await expect.poll(() => cells(page)).toEqual(before);
});

test('the terminal face draws text but leaves lines and blocks to a font one cell wide', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('dachsterm.theme', 'pixel-pocket'));
  await page.goto('/tests/ui/fixtures/terminal-pane.html');
  await expect(page.locator('.xterm-rows')).toBeVisible();
  await expect.poll(() => ratio(page)).toBeCloseTo(pixelCell, 2);
  const widths = await page.evaluate(() => {
    const context = document.createElement('canvas').getContext('2d')!;
    const family = getComputedStyle(document.documentElement).getPropertyValue('--font-mono');
    context.font = `12px ${family}`;
    return Object.fromEntries(
      ['a', '가', '─', '│', '█', '●', '→'].map((text) => [text, context.measureText(text).width]),
    );
  });
  expect(widths.a).toBe(6);
  expect(widths['가']).toBe(12);
  // The bitmap face has these at 12px, two cells, which would break every full-screen program.
  for (const text of ['─', '│', '█', '●', '→']) expect(widths[text], text).toBeLessThan(9);
});

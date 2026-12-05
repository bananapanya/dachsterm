import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/terminal-pane';

async function open(page: Page) {
  await page.goto('/tests/ui/fixtures/terminal-pane.html');
  await expect(page.locator('.xterm-rows')).toBeVisible();
  // The fixture's tab never connects. Mark it connected as the app's event would.
  await page.evaluate(() => {
    const session = window.__terminalPane.session as unknown as {
      update: (s: object) => void;
      snapshot: () => object;
    };
    session.update({ ...session.snapshot(), status: 'connected', message: '연결됨' });
  });
}
const report = (page: Page, body: string) =>
  page.evaluate((value) => window.__terminalPane.session.programStatus.report(value), body);
const token = (page: Page, name: string) =>
  page.evaluate((n) => {
    const probe = document.createElement('i');
    probe.style.color = `var(${n})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);

test('the pane is outlined while its program wants the user, over the terminal (AW.3)', async ({
  page,
}) => {
  await open(page);
  const outline = page.locator('.pane-attention');
  await report(page, 'state=working');
  await expect(outline).toHaveCount(0);

  await report(page, 'state=blocked:kind=question');
  await expect(outline).toHaveAttribute('data-state', 'blocked');
  const pane = await page.locator('.terminal-pane').boundingBox();
  expect(await outline.boundingBox()).toEqual(pane);
  // It must sit above xterm's own layers, or the screen would hide the sides.
  const above = await page.evaluate(() => {
    const z = (selector: string) =>
      Number(getComputedStyle(document.querySelector(selector)!).zIndex) || 0;
    return z('.pane-attention') > z('.xterm-screen');
  });
  expect(above).toBe(true);
  await expect(outline).toHaveCSS('border-top-color', await token(page, '--color-status-warning'));
  await expect(outline).not.toHaveCSS('animation-name', 'none');

  await report(page, 'state=done');
  await expect(outline).toHaveCSS('border-top-color', await token(page, '--color-status-success'));
  // A result on the pane in use stays until the user acts there, as the tab's badge does.
  await page.locator('.xterm-helper-textarea').press('a');
  await expect(outline).toHaveCount(0);
});

test('a waiting outline holds still when the system asks for less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await report(page, 'state=blocked');
  await expect(page.locator('.pane-attention')).toHaveCSS('animation-name', 'none');
});

import { expect, test, type Locator } from '@playwright/test';
import { themes } from '../../src/themes/registry';
import { contrast } from './contrast';
import type {} from './fixtures/chat';

async function buttonContrast(button: Locator) {
  const [ink, fill] = await button.evaluate((element) => {
    const style = getComputedStyle(element);
    // Canvas resolves both rgb() and the color(srgb ...) used for hover and press.
    const ctx = document.createElement('canvas').getContext('2d')!;
    return [style.color, style.backgroundColor].map((color) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data;
      if (alpha !== 255) throw new Error('Expected a solid button color');
      return [r, g, b];
    });
  });
  return contrast(ink, fill);
}

for (const kind of ['send', 'delete'] as const) {
  test(`${kind} button keeps its label legible when hovered and pressed in every theme`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (kind === 'send') {
      await page.goto('/tests/ui/fixtures/chat.html');
      const prompt = page.getByRole('textbox', { name: '프롬프트' });
      await expect(prompt).toBeEnabled();
      await page.evaluate(() =>
        window.__chatEmit([{ kind: 'started', session: 's', model: 'm', cwd: '' }]),
      );
      await prompt.fill('메시지');
    } else {
      await page.goto('/tests/ui/fixtures/dialog-audit.html?screen=file-delete');
    }
    const button = page.getByRole('button', {
      name: kind === 'send' ? '보내기' : '삭제',
      exact: true,
    });
    await expect(button).toBeEnabled();
    for (const theme of themes) {
      await page.evaluate(async (definition) => {
        const modulePath = '/src/themes/adapters/css.ts';
        const { applyTheme } = await import(modulePath);
        applyTheme(definition);
      }, theme);
      expect(await buttonContrast(button), theme.name).toBeGreaterThanOrEqual(4.5);
      await button.hover();
      expect(await buttonContrast(button), theme.name + ' hover').toBeGreaterThanOrEqual(4.5);
      await page.mouse.down();
      expect(await buttonContrast(button), theme.name + ' press').toBeGreaterThanOrEqual(4.5);
      await page.mouse.move(0, 0);
      await page.mouse.up();
    }
  });
}

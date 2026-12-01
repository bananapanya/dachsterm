import { expect, test, type Page } from '@playwright/test';
import type {} from './fixtures/terminal-pane';

declare global {
  interface Window {
    __hangulSent: string[];
  }
}

type Event =
  | { key: string; keyCode: number }
  | { inputType: 'insertText' | 'insertReplacementText'; data: string; value: string };

/**
 * Plays events on xterm's textarea in order. Input events carry the textarea's value afterwards,
 * as the input method leaves it.
 */
const play = (page: Page, events: Event[]) =>
  page.evaluate(async (events) => {
    const textarea = window.__terminalPane.session.terminal.textarea!;
    textarea.focus();
    for (const event of events) {
      if ('key' in event) {
        const init = { key: event.key, keyCode: event.keyCode, bubbles: true, cancelable: true };
        textarea.dispatchEvent(new KeyboardEvent('keydown', init));
        textarea.dispatchEvent(new KeyboardEvent('keyup', init));
      } else {
        textarea.value = event.value;
        const init = { inputType: event.inputType, data: event.data, bubbles: true };
        textarea.dispatchEvent(new InputEvent('input', { ...init, composed: true }));
      }
      // Each key is its own turn, as when a person types.
      await new Promise((done) => setTimeout(done, 10));
    }
  }, events);

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/ui/fixtures/terminal-pane.html');
  await expect(page.locator('.xterm-rows')).toBeVisible();
  await page.evaluate(() => {
    window.__hangulSent = [];
    window.__terminalPane.session.terminal.onData((data) => window.__hangulSent.push(data));
  });
});

test('Hangul from an input method without composition events reaches the shell', async ({
  page,
}) => {
  // The order the macOS Korean input method uses in WebKit: each key's text, then its keydown.
  await play(page, [
    { inputType: 'insertText', data: 'ㄱ', value: 'ㄱ' },
    { key: 'ㄱ', keyCode: 229 },
    { inputType: 'insertReplacementText', data: '가', value: '가' },
    { key: 'ㅏ', keyCode: 229 },
    { inputType: 'insertReplacementText', data: '간', value: '간' },
    { key: 'ㄴ', keyCode: 229 },
    { inputType: 'insertReplacementText', data: '가', value: '가' },
    { inputType: 'insertText', data: '나', value: '가나' },
    { key: 'ㅏ', keyCode: 229 },
  ]);
  expect(await page.evaluate(() => window.__hangulSent.join(''))).toBe('가');
  // The syllable being written shows at the cursor until it is sent.
  await expect(page.locator('.composition-view')).toHaveText('나');
  await expect(page.locator('.composition-view')).toBeVisible();

  await play(page, [{ key: 'Enter', keyCode: 13 }]);
  expect(await page.evaluate(() => window.__hangulSent.join(''))).toBe('가나\r');
  await expect(page.locator('.composition-view')).toBeHidden();
});

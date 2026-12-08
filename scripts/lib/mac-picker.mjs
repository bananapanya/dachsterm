// The OS file picker for native scripts on both systems. Windows answers the real one
// (native-picker.mjs). A Mac's picker would come to the front of the person's screen, so there the
// page's call to the command that opens it gets its answer here, and the picker itself is not run:
// everything the app does with the answer is.
import { expect } from '@playwright/test';
import { mac } from './local-shell.mjs';
import { answerPicker } from './native-picker.mjs';

/** Answers the page's next call to `command` with `answer`, in place of the app. */
export async function standIn(page, command, answer) {
  await page.evaluate(
    ({ command, answer }) => {
      if (!window.__dachstermPickers) {
        const pickers = (window.__dachstermPickers = new Map());
        const send = window.fetch;
        // The page's calls go out through `fetch` (Tauri's ipc-protocol.js).
        window.fetch = (url, options) => {
          const name = /^ipc:\/\/localhost\/(\w+)$/.exec(String(url))?.[1];
          if (!pickers.has(name)) return send.call(window, url, options);
          const body = JSON.stringify(pickers.get(name));
          pickers.delete(name);
          return Promise.resolve(
            new Response(body, {
              headers: { 'content-type': 'application/json', 'Tauri-Response': 'ok' },
            }),
          );
        };
      }
      window.__dachstermPickers.set(command, answer);
    },
    { command, answer },
  );
}

/**
 * Opens a file picker with `open` and chooses `file`, or closes it without one (`null`). `title`
 * and `suggestedName` find the real picker; `command` is the app's command that opens it, and
 * `answer` what that command returns when it is not just the file's path.
 */
export async function pickFile(page, open, { pid, title, suggestedName, command, file, answer }) {
  if (!mac) {
    await open();
    answerPicker(pid, title, file, suggestedName);
    return;
  }
  await standIn(page, command, answer === undefined ? file : answer);
  await open();
  await expect
    .poll(() => page.evaluate((name) => window.__dachstermPickers.has(name), command))
    .toBe(false);
}

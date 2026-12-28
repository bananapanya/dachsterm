// Closing a local tab whose shell left a program running in the background. That program keeps the
// terminal open, and a tab that waited for it would hold one of the 32 places until it ends.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanShell, windows } from './lib/local-shell.mjs';
import { launchNativeApp } from './lib/native-app.mjs';

if (windows) throw new Error('A Windows console ends with its shell; this check is for macOS.');
const TABS = 36;
const directory = await mkdtemp(path.join(tmpdir(), 'dachsterm-local-close-'));
const pids = path.join(directory, 'pids');
const started = async () =>
  (await readFile(pids, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(Number);
const state = (pid) =>
  spawnSync('ps', ['-o', 'tty=,command=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();

/** Opens a shell through the app's own command, runs `line` and closes the tab once `ready`. */
async function openRunClose(page, line, count) {
  const id = await page.evaluate(async (line) => {
    const { invoke, transformCallback } = window.__TAURI_INTERNALS__;
    const { targets } = await invoke('local_targets');
    const target = targets.find((t) => t.kind === 'shell') ?? targets[0];
    const id = crypto.randomUUID();
    const seen = ((window.localCloseSeen ??= {})[id] = []);
    const channel = transformCallback(({ message }) => {
      if (message?.type === 'state') seen.push(message.status);
      if (message?.type === 'data') void invoke('local_ack', { id, seq: message.seq });
    });
    await invoke('local_open', {
      id,
      targetId: target.id,
      folder: null,
      channel: null,
      cols: 80,
      rows: 24,
      onEvent: `__CHANNEL__:${channel}`,
    });
    await invoke('local_input', { id, data: line, group: false });
    return id;
  }, line);
  for (let i = 0; (await started()).length < count; i++) {
    assert(i < 200, 'the background program did not start');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await page.evaluate((id) => window.__TAURI_INTERNALS__.invoke('local_close', { id }), id);
  for (let i = 0; ; i++) {
    const [closed, gone] = await page.evaluate(
      (id) =>
        window.__TAURI_INTERNALS__.invoke('local_ack', { id, seq: 0 }).then(
          () => [window.localCloseSeen[id].includes('closed'), false],
          () => [window.localCloseSeen[id].includes('closed'), true],
        ),
      id,
    );
    if (closed && gone) return;
    assert(i < 100, 'the closed tab still holds its place');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

let app;
try {
  app = await launchNativeApp({ directory, env: cleanShell(directory) });
  const line = `nohup sleep 600 & echo $! >> '${pids}'; disown\r`;
  for (let tab = 1; tab <= TABS; tab++) {
    await openRunClose(app.page, line, tab);
    const pid = (await started()).at(-1);
    // Otherwise the tab ended because its program did, which proves nothing. The shell writes the
    // pid as it forks, so on a busy machine `ps` can still show the shell for a moment.
    for (let i = 0; i < 40 && /zsh|bash/.test(state(pid)); i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.match(state(pid), /sleep 600/, 'the background program ended with the tab');
  }
  console.log(`PASS ${TABS} closed tabs gave their places back while their programs ran on`);
} finally {
  await app?.stop();
  for (const pid of await started()) if (/sleep 600/.test(state(pid))) process.kill(pid);
  await rm(directory, { recursive: true, force: true });
}

// Starts the built macOS app with its debug-only test channel (src-tauri/src/test_channel.rs) and
// talks to it: running code in the page, key and mouse events into the app's own window, and
// snapshots. The window is transparent and never takes focus, so checks do not fight a person at
// the keyboard and several apps can run at once.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import net from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { installBody } from './mac-injected.mjs';

/** An error thrown in the page, such as a strict mode violation. */
export class PageError extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// macOS virtual key codes (ANSI layout) and the characters AppKit reports for them.
const letters = "asdfhgzxcv\0bqweryt123465=97-80]ou[ip\0lj'k;\\,/nm.\0\0`";
const special = {
  Enter: [36, '\r'],
  Tab: [48, '\t'],
  Space: [49, ' '],
  Backspace: [51, '\x7f'],
  Escape: [53, '\x1b'],
  Delete: [117, ''],
  Home: [115, ''],
  End: [119, ''],
  PageUp: [116, ''],
  PageDown: [121, ''],
  ArrowLeft: [123, ''],
  ArrowRight: [124, ''],
  ArrowDown: [125, ''],
  ArrowUp: [126, ''],
  F1: [122, ''],
  F2: [120, ''],
  F3: [99, '\uf706'],
  F5: [96, '\uf708'],
  F10: [109, '\uf70d'],
};
const shifted = {
  '~': '`',
  '!': '1',
  '@': '2',
  '#': '3',
  $: '4',
  '%': '5',
  '^': '6',
  '&': '7',
  '*': '8',
  '(': '9',
  ')': '0',
  _: '-',
  '+': '=',
  '{': '[',
  '}': ']',
  '|': '\\',
  ':': ';',
  '"': "'",
  '<': ',',
  '>': '.',
  '?': '/',
};
/** Playwright's modifier names; `ControlOrMeta` is Command on macOS, as Playwright maps it. */
export const modifierNames = {
  Shift: 'shift',
  Control: 'control',
  Alt: 'option',
  Meta: 'command',
  ControlOrMeta: 'command',
};

/** One key as AppKit would deliver it: key code, characters, and characters without modifiers. */
export function keyEvent(key, modifiers = []) {
  // Playwright also takes physical key names.
  key = { Period: '.', Comma: ',', Backslash: '\\', Backquote: '`' }[key] ?? key;
  if (special[key]) {
    const [keyCode, text] = special[key];
    return { keyCode, characters: text, unmodified: text, modifiers };
  }
  if ([...key].length !== 1) throw new Error(`unknown key ${key}`);
  let base = key.toLowerCase();
  let mods = modifiers;
  if (shifted[key]) base = shifted[key];
  if ((shifted[key] || key !== base) && !mods.includes('shift')) mods = [...mods, 'shift'];
  const keyCode = letters.indexOf(base);
  let characters = key;
  if (mods.includes('control') && /[a-z]/.test(base))
    characters = String.fromCharCode(base.charCodeAt(0) - 96);
  return { keyCode: keyCode < 0 ? 0 : keyCode, characters, unmodified: base, modifiers: mods };
}

/** `Control+Shift+L` style, as Playwright writes it. */
export function parseChord(chord) {
  const parts = chord.split('+');
  let key = parts.pop() || '+';
  // `Control+U` names the U key; only a chord that says Shift presses it.
  if (parts.length && !parts.includes('Shift') && /^[A-Z]$/.test(key)) key = key.toLowerCase();
  return { key, modifiers: parts.map((p) => modifierNames[p] ?? p.toLowerCase()) };
}

export class MacChannel {
  constructor(port, label = 'main') {
    this.base = `http://127.0.0.1:${port}`;
    this.label = label;
  }

  async request(route, body) {
    const response = await fetch(`${this.base}${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : JSON.stringify({ label: this.label, ...body }),
    });
    if ((response.headers.get('content-type') ?? '').startsWith('image/'))
      return Buffer.from(await response.arrayBuffer());
    const reply = await response.json();
    if (!response.ok) throw new Error(`test channel ${route}: ${reply.error}`);
    return reply;
  }

  status() {
    return this.request('/status');
  }

  /** Runs a function body in the page; it returns `{ value }`, `{ error }` or `{ needsInstall }`. */
  async call(source, args, timeoutMs) {
    // WebKit's `stack` has only the frames, so the message goes first.
    const body = `try {
      const value = await (${source})(${args});
      return JSON.stringify({ value: value === undefined ? null : value });
    } catch (error) {
      if (error === 'needsInstall') return JSON.stringify({ needsInstall: true });
      const text = error instanceof Error ? error.message + '\\n' + error.stack : String(error);
      return JSON.stringify({ error: text });
    }`;
    const reply = await this.request('/eval', { body, timeoutMs });
    if (!reply.ok) throw new Error(`evaluate: ${reply.error}`);
    return JSON.parse(reply.value);
  }

  /** Runs `fn(arg)` in the page like Playwright's `page.evaluate`; the result must be JSON. */
  async evaluate(fn, arg, timeoutMs) {
    const source = typeof fn === 'function' ? fn.toString() : `() => (${fn})`;
    const result = await this.call(source, arg === undefined ? '' : JSON.stringify(arg), timeoutMs);
    if ('error' in result) throw new Error(`evaluate: ${result.error}`);
    return result.value;
  }

  /**
   * Runs `fn(pw, helpers, arg)` with Playwright's in-page script (scripts/lib/mac-injected.mjs),
   * installing it first when the page does not have it yet (a new page or a reload).
   */
  async run(fn, arg, timeoutMs) {
    const prelude = `const pw = window.__dachstermPw; if (!pw) throw 'needsInstall';`;
    const source = `async (arg) => { ${prelude} return (${fn})(pw, window.__dachstermHelpers, arg); }`;
    const args = arg === undefined ? 'undefined' : JSON.stringify(arg);
    let result = await this.call(source, args, timeoutMs);
    if (result.needsInstall) {
      const installed = await this.request('/eval', { body: installBody(), timeoutMs: 30000 });
      if (!installed.ok) throw new Error(`installing the in-page script: ${installed.error}`);
      result = await this.call(source, args, timeoutMs);
    }
    if ('error' in result) throw new PageError(result.error);
    return result.value;
  }

  /**
   * Counts of trusted input events the page has handled. The channel returns as soon as AppKit
   * has the event, but WebKit holds each key until the page handled the one before, so callers
   * wait on these counts, as Playwright returns only after the page handled the input. The mouse
   * is counted by its pointer and its mouse events, whichever come: a page that cancels
   * `pointerdown` gets no mouse events, and some releases have come without a `pointerup`.
   */
  inputCounts() {
    return this.evaluate(() => {
      if (!window.__dachstermInput) {
        const counts = { keydown: 0, keyup: 0, mousedown: 0, mouseup: 0, mousemove: 0 };
        window.__dachstermInput = counts;
        for (const type of Object.keys(counts))
          for (const event of new Set([type, type.replace('mouse', 'pointer')]))
            window.addEventListener(event, (e) => e.isTrusted && counts[type]++, true);
      }
      return { ...window.__dachstermInput };
    });
  }

  async handled(type, before, timeout = 5000) {
    const until = Date.now() + timeout;
    for (;;) {
      // A page that reloaded lost its counts; the input went to the page before it.
      const now = await this.evaluate((type) => window.__dachstermInput?.[type] ?? null, type);
      if (now === null || now > before) return;
      if (Date.now() > until)
        throw new Error(`the page did not handle the ${type} in ${timeout} ms`);
      await sleep(5);
    }
  }

  /** One key with its modifiers; `held` are modifiers already down (`keyboard.down('Shift')`). */
  async press(chord, held = []) {
    const { key, modifiers } = parseChord(chord);
    const event = keyEvent(key, [...new Set([...held, ...modifiers])]);
    const before = (await this.inputCounts()).keyup;
    await this.request('/key', { ...event, down: true });
    await this.request('/key', { ...event, down: false });
    await this.handled('keyup', before);
  }

  /** Half of a key press: a key goes down and stays, or comes up. */
  async hold(key, down, held = []) {
    const type = down ? 'keydown' : 'keyup';
    const before = (await this.inputCounts())[type];
    await this.request('/key', { ...keyEvent(key, held), down });
    await this.handled(type, before);
  }

  async type(text, held = []) {
    for (const char of text) await this.press(char === ' ' ? 'Space' : char, held);
  }

  async mouse(kind, x, y, options = {}) {
    const type = { down: 'mousedown', up: 'mouseup', move: 'mousemove', drag: 'mousemove' }[kind];
    const before = (await this.inputCounts())[type];
    await this.request('/mouse', { kind, x, y, button: 'left', clickCount: 1, ...options });
    // A move to where the pointer already is fires no mousemove, so a move only waits briefly.
    if (type === 'mousemove') await this.handled(type, before, 300).catch(() => {});
    else await this.handled(type, before);
  }

  async click(x, y, { button = 'left', clickCount = 1 } = {}) {
    await this.mouse('move', x, y);
    for (let count = 1; count <= clickCount; count++) {
      await this.mouse('down', x, y, { button, clickCount: count });
      await this.mouse('up', x, y, { button, clickCount: count });
    }
  }

  screenshot() {
    return this.request('/screenshot', {});
  }
}

/**
 * The web data the app keeps for this data folder (test_channel.rs names the store the same way).
 * Scripts restart the app on one folder, so it goes only when the script ends.
 */
const stores = new Set();
function removeStoreAtExit(directory) {
  const hex = createHash('sha256').update(directory).digest('hex').slice(0, 32);
  const id = [8, 12, 16, 20].reduceRight((s, at) => `${s.slice(0, at)}-${s.slice(at)}`, hex);
  if (stores.has(id)) return;
  stores.add(id);
  process.once('exit', () => {
    for (const kind of ['WebKit', 'Caches'])
      for (const name of [id, id.toUpperCase()])
        rmSync(path.join(homedir(), 'Library', kind, 'dachsterm', 'WebsiteDataStore', name), {
          recursive: true,
          force: true,
        });
  });
}

/** `pid` and the processes under it, as `taskkill /T` takes them on Windows. */
function processTree(pid) {
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((row) => row.trim().split(/\s+/).map(Number));
  const tree = [pid];
  for (let i = 0; i < tree.length; i++)
    for (const [child, parent] of rows) if (parent === tree[i]) tree.push(child);
  return tree;
}

/**
 * `directory` isolates the app's data from the user's. `visible` shows the window to a person.
 * `env`, `stderr` and `stop({ force })` are those of `launchNativeApp`.
 */
export async function launchMacApp({ executable, directory, visible = false, env = {}, stderr }) {
  if (process.platform !== 'darwin') throw new Error('macOS is required.');
  if (!existsSync(executable)) throw new Error(`The app is not built: ${executable}`);
  const port = await freePort();
  const app = spawn(path.resolve(executable), [], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...process.env,
      DACHSTERM_TEST_DATA_DIR: directory,
      DACHSTERM_TEST_CHANNEL_PORT: String(port),
      ...(visible ? { DACHSTERM_TEST_VISIBLE: '1' } : {}),
      ...env,
    },
  });
  let errors = '';
  app.stderr.on('data', (chunk) => {
    errors = (errors + chunk).slice(-4000);
    stderr?.(chunk.toString());
  });
  removeStoreAtExit(directory);
  const channel = new MacChannel(port);
  const ended = () => app.exitCode !== null || app.signalCode !== null;
  const stop = async ({ force = false } = {}) => {
    if (ended()) return;
    if (force) {
      for (const pid of processTree(app.pid)) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // It ended on its own in between.
        }
      }
    } else {
      // The window's close button. The page may go away before the call reports back.
      await channel
        .evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:window|close'), undefined, 2000)
        .catch(() => {});
    }
    for (let i = 0; i < 40 && !ended(); i++) await sleep(100);
    if (!ended()) app.kill('SIGKILL');
    for (let i = 0; i < 20 && !ended(); i++) await sleep(100);
  };
  for (let i = 0; i < 120; i++) {
    if (ended()) break;
    try {
      const ready = await channel.evaluate(
        () => document.readyState === 'complete' && !!document.querySelector('#root > *'),
      );
      if (ready) return { app, channel, stop, port };
    } catch {
      // The listener or the page is not up yet.
    }
    await sleep(250);
  }
  await stop();
  throw new Error(`The app's test channel did not answer.\n${errors}`);
}

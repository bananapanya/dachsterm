// Playwright-shaped Page, Keyboard, Mouse and Browser objects over the macOS test channel, so the
// native checks written against WebView2's CDP port run against WKWebView. Each app window is a
// page. What has no counterpart here (CDP sessions, navigation to URLs) throws instead of
// pretending.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MacChannel, launchMacApp, modifierNames } from './mac-channel.mjs';
import { Locator, withGetters } from './mac-locator.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const channelModifiers = (names = []) => names.map((name) => modifierNames[name] ?? name);

class Keyboard {
  constructor(page) {
    this._page = page;
    this._held = new Set();
  }

  async down(key) {
    if (modifierNames[key]) this._held.add(modifierNames[key]);
    else await this._page._channel.hold(key, true, [...this._held]);
  }

  async up(key) {
    if (modifierNames[key]) this._held.delete(modifierNames[key]);
    else await this._page._channel.hold(key, false, [...this._held]);
  }

  async press(key, options = {}) {
    await this._page._channel.press(key, [...this._held]);
    if (options.delay) await sleep(options.delay);
  }

  async type(text, options = {}) {
    for (const char of text) {
      await this._page._channel.press(char === ' ' ? 'Space' : char, [...this._held]);
      if (options.delay) await sleep(options.delay);
    }
  }

  async insertText(text) {
    await this._page._channel.evaluate((t) => document.execCommand('insertText', false, t), text);
  }
}

class Mouse {
  constructor(page) {
    this._page = page;
    this._x = 0;
    this._y = 0;
    this._down = false;
  }

  async move(x, y, options = {}) {
    const steps = Math.max(1, options.steps ?? 1);
    const [fromX, fromY] = [this._x, this._y];
    for (let i = 1; i <= steps; i++) {
      const at = [fromX + ((x - fromX) * i) / steps, fromY + ((y - fromY) * i) / steps];
      // WebKit hit-tests a plain move only in the active window, which a test window never is; a
      // dragged move is always handled, and reaches the page with no button down.
      await this._page._channel.mouse('drag', at[0], at[1]);
    }
    [this._x, this._y] = [x, y];
  }

  async down(options = {}) {
    await this._page._channel.mouse('down', this._x, this._y, {
      button: options.button ?? 'left',
      clickCount: options.clickCount ?? 1,
      modifiers: [...this._page.keyboard._held],
    });
    this._down = true;
  }

  async up(options = {}) {
    await this._page._channel.mouse('up', this._x, this._y, {
      button: options.button ?? 'left',
      clickCount: options.clickCount ?? 1,
      modifiers: [...this._page.keyboard._held],
    });
    this._down = false;
  }

  async click(x, y, options = {}) {
    await this.move(x, y);
    const button = options.button ?? 'left';
    const held = [...this._page.keyboard._held];
    const modifiers = [...new Set([...held, ...channelModifiers(options.modifiers)])];
    for (let count = 1; count <= (options.clickCount ?? 1); count++) {
      await this._page._channel.mouse('down', x, y, { button, clickCount: count, modifiers });
      if (options.delay) await sleep(options.delay);
      await this._page._channel.mouse('up', x, y, { button, clickCount: count, modifiers });
    }
  }

  async dblclick(x, y, options = {}) {
    await this.click(x, y, { ...options, clickCount: 2 });
  }

  /**
   * Not a native wheel event: the channel has none yet. The page gets a wheel event at the
   * pointer, and when nothing cancels it the nearest scrollable ancestor scrolls by the delta.
   */
  async wheel(deltaX, deltaY) {
    await this._page._channel.evaluate(
      (a) => {
        const target = document.elementFromPoint(a.x, a.y) ?? document.body;
        const event = new WheelEvent('wheel', {
          deltaX: a.deltaX,
          deltaY: a.deltaY,
          clientX: a.x,
          clientY: a.y,
          bubbles: true,
          cancelable: true,
        });
        if (!target.dispatchEvent(event)) return;
        let node = target;
        const scrolls = (n) =>
          n.scrollHeight > n.clientHeight && /(auto|scroll)/.test(getComputedStyle(n).overflowY);
        while (node && !scrolls(node)) node = node.parentElement;
        (node ?? document.scrollingElement).scrollBy(a.deltaX, a.deltaY);
      },
      { x: this._x, y: this._y, deltaX, deltaY },
    );
  }
}

/** Collects page errors and console messages for `page.on`; earlier ones are not seen. */
function drainEvents() {
  if (!window.__dachstermEvents) {
    const queue = (window.__dachstermEvents = []);
    addEventListener('error', (e) =>
      queue.push({ type: 'pageerror', message: e.message, stack: e.error?.stack }),
    );
    addEventListener('unhandledrejection', (e) =>
      queue.push({
        type: 'pageerror',
        message: String(e.reason?.message ?? e.reason),
        stack: e.reason?.stack,
      }),
    );
    for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
      const original = console[level];
      console[level] = (...args) => {
        queue.push({ type: 'console', level, text: args.map(String).join(' ') });
        original.apply(console, args);
      };
    }
  }
  return window.__dachstermEvents.splice(0);
}

export class MacPage {
  constructor(browser, label) {
    this._apiName = 'Page';
    this._browser = browser;
    this._label = label;
    this._channel = new MacChannel(browser._port, label);
    this._timeout = 30000;
    this._url = '';
    this._closed = false;
    this._handlers = new Map();
    this.keyboard = new Keyboard(this);
    this.mouse = new Mouse(this);
  }

  locator(selector, options) {
    return new Locator(this, selector, options);
  }

  context() {
    return this._browser._context;
  }

  url() {
    return this._url;
  }

  isClosed() {
    return this._closed;
  }

  setDefaultTimeout(timeout) {
    this._timeout = timeout;
  }

  setDefaultNavigationTimeout() {}

  async bringToFront() {}

  title() {
    return this._channel.evaluate(() => document.title);
  }

  evaluate(fn, arg) {
    return this._channel.evaluate(fn, arg);
  }

  async waitForFunction(fn, arg, options = {}) {
    const timeout = options.timeout ?? this._timeout;
    const interval = typeof options.polling === 'number' ? options.polling : 100;
    const deadline = Date.now() + timeout;
    for (;;) {
      const value = await this._channel.evaluate(fn, arg);
      if (value) return { jsonValue: async () => value, dispose: async () => {} };
      if (Date.now() > deadline)
        throw new Error(`page.waitForFunction: Timeout ${timeout}ms exceeded.`);
      await sleep(interval);
    }
  }

  waitForTimeout(ms) {
    return sleep(ms);
  }

  async goto() {
    throw new Error(
      'page.goto is not available over the macOS test channel; the app loads its own page.',
    );
  }

  async reload() {
    await this._channel.evaluate(() => {
      window.__dachstermReloading = true;
      setTimeout(() => location.reload(), 0);
    });
    const deadline = Date.now() + this._timeout;
    for (;;) {
      await sleep(100);
      const ready = await this._channel
        .evaluate(
          () =>
            !window.__dachstermReloading &&
            document.readyState === 'complete' &&
            !!document.querySelector('#root > *'),
        )
        .catch(() => false);
      if (ready) return null;
      if (Date.now() > deadline) throw new Error('page.reload: the page did not load again.');
    }
  }

  async setViewportSize({ width, height }) {
    await this._channel.request('/resize', { width, height });
    this._viewport = { width, height };
    await this.waitForFunction(
      (s) => innerWidth === s.width && innerHeight === s.height,
      { width, height },
      { timeout: 5000 },
    );
  }

  viewportSize() {
    return this._viewport ?? null;
  }

  /** The web view as PNG. `clip` is in CSS pixels; the snapshot is at the screen's scale. */
  async screenshot(options = {}) {
    let png = await this._channel.screenshot();
    if (options.clip) {
      const scale = png.readUInt32BE(16) / (await this._channel.evaluate(() => innerWidth));
      const folder = mkdtempSync(path.join(tmpdir(), 'dachsterm-shot-'));
      try {
        const file = path.join(folder, 'shot.png');
        writeFileSync(file, png);
        const c = options.clip;
        const [x, y, w, h] = [c.x, c.y, c.width, c.height].map((v) => Math.round(v * scale));
        execFileSync(
          'sips',
          ['-c', String(h), String(w), '--cropOffset', String(y), String(x), file],
          { stdio: 'ignore' },
        );
        png = readFileSync(file);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    }
    if (options.path) writeFileSync(options.path, png);
    return png;
  }

  on(event, handler) {
    if (!this._handlers.has(event)) this._handlers.set(event, new Set());
    this._handlers.get(event).add(handler);
    return this;
  }

  off(event, handler) {
    this._handlers.get(event)?.delete(handler);
    return this;
  }

  once(event, handler) {
    const wrapped = (...args) => {
      this.off(event, wrapped);
      handler(...args);
    };
    return this.on(event, wrapped);
  }

  waitForEvent(event, options = {}) {
    const timeout = typeof options === 'number' ? options : (options.timeout ?? this._timeout);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`page.waitForEvent('${event}'): Timeout ${timeout}ms exceeded.`)),
        timeout,
      );
      this.once(event, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
    });
  }

  _emit(event, value) {
    for (const handler of [...(this._handlers.get(event) ?? [])]) handler(value);
  }

  async _pollEvents() {
    if (!this._handlers.get('pageerror')?.size && !this._handlers.get('console')?.size) return;
    const events = await this._channel.evaluate(drainEvents).catch(() => []);
    for (const e of events) {
      if (e.type === 'pageerror') {
        const error = new Error(e.message);
        if (e.stack) error.stack = `${e.message}\n${e.stack}`;
        this._emit('pageerror', error);
      } else this._emit('console', { type: () => e.level, text: () => e.text, page: () => this });
    }
  }

  async close() {
    if (this._label === 'main') await this._browser.close();
    else await this._channel.evaluate(() => window.close()).catch(() => {});
  }
}
withGetters(MacPage.prototype);

/** The app as Playwright's Browser with one context whose pages are the app's windows. */
export class MacBrowser {
  constructor(port, app) {
    this._port = port;
    this._app = app;
    this._pages = new Map();
    this._context = {
      pages: () => [...this._pages.values()],
      browser: () => this,
      grantPermissions: async () => {},
      newCDPSession: async () => {
        throw new Error('CDP sessions are WebView2-only; WKWebView has no CDP endpoint.');
      },
      close: () => this.close(),
    };
  }

  contexts() {
    return [this._context];
  }

  version() {
    return 'WKWebView';
  }

  /** Follows the app's windows (pages) and delivers page events until the app closes. */
  async _sync() {
    const { labels } = await new MacChannel(this._port).request('/windows');
    for (const label of labels) {
      if (!this._pages.has(label)) this._pages.set(label, new MacPage(this, label));
    }
    for (const [label, page] of this._pages) {
      if (labels.includes(label)) continue;
      this._pages.delete(label);
      page._closed = true;
      page._emit('close', page);
    }
    await Promise.all(
      [...this._pages.values()].map(async (page) => {
        page._url = await page._channel.evaluate(() => location.href).catch(() => page._url);
        await page._pollEvents();
      }),
    );
  }

  _watch() {
    let busy = false;
    this._timer = setInterval(() => {
      if (busy) return;
      busy = true;
      // A failed round is retried on the next tick; the app closing ends the timer.
      this._sync()
        .catch(() => {})
        .finally(() => (busy = false));
    }, 250);
  }

  async close(options) {
    clearInterval(this._timer);
    for (const page of this._pages.values()) {
      page._closed = true;
      page._emit('close', page);
    }
    await this._stop?.(options);
  }
}

/** Starts the app and returns the same shape as `launchNativeApp` on Windows. */
export async function launchMacPage(options) {
  const { app, stop, port } = await launchMacApp(options);
  const browser = new MacBrowser(port, app);
  browser._stop = stop;
  await browser._sync();
  browser._watch();
  app.once('exit', () => {
    clearInterval(browser._timer);
    for (const page of browser._pages.values()) {
      if (page._closed) continue;
      page._closed = true;
      page._emit('close', page);
    }
  });
  const page = browser._pages.get('main');
  page._viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  return { app, browser, page, version: 'WKWebView', stop: (options) => browser.close(options) };
}

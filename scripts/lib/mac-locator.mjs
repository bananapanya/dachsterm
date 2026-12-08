// A Playwright-shaped Locator over the macOS test channel. Selectors are built exactly as
// Playwright's client builds them and resolved by Playwright's own in-page script, so the native
// checks written for WebView2 keep their meaning. `_apiName` and `_expect` are the contract the
// `expect` of @playwright/test uses, so its locator assertions work unchanged.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PageError } from './mac-channel.mjs';

const require = createRequire(import.meta.url);
const { iso } = require('playwright-core/lib/coreBundle');
const { escapeForAttributeSelector: attr, escapeForTextSelector: text } = iso;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const backoff = [0, 20, 50, 100, 100, 500];

export const selectors = {
  role(role, o = {}) {
    const props = [];
    for (const key of ['checked', 'disabled', 'selected', 'expanded']) {
      if (o[key] !== undefined) props.push([key, String(o[key])]);
    }
    if (o.includeHidden !== undefined) props.push(['include-hidden', String(o.includeHidden)]);
    if (o.level !== undefined) props.push(['level', String(o.level)]);
    if (o.name !== undefined) props.push(['name', attr(o.name, !!o.exact)]);
    if (o.description !== undefined) props.push(['description', attr(o.description, !!o.exact)]);
    if (o.pressed !== undefined) props.push(['pressed', String(o.pressed)]);
    return `internal:role=${role}${props.map(([n, v]) => `[${n}=${v}]`).join('')}`;
  },
  text: (value, o) => `internal:text=${text(value, !!o?.exact)}`,
  label: (value, o) => `internal:label=${text(value, !!o?.exact)}`,
  attribute: (name, value, o) => `internal:attr=[${name}=${attr(value, o?.exact || false)}]`,
  testId: (value) => `internal:testid=[data-testid=${attr(value, true)}]`,
};

/** `getByRole` and the rest, for both pages and locators. */
export function withGetters(target) {
  Object.assign(target, {
    getByRole(role, o) {
      return this.locator(selectors.role(role, o));
    },
    getByText(value, o) {
      return this.locator(selectors.text(value, o));
    },
    getByLabel(value, o) {
      return this.locator(selectors.label(value, o));
    },
    getByPlaceholder(value, o) {
      return this.locator(selectors.attribute('placeholder', value, o));
    },
    getByTitle(value, o) {
      return this.locator(selectors.attribute('title', value, o));
    },
    getByAltText(value, o) {
      return this.locator(selectors.attribute('alt', value, o));
    },
    getByTestId(value) {
      return this.locator(selectors.testId(value));
    },
  });
}

export class Locator {
  constructor(page, selector, options = {}) {
    this._apiName = 'Locator';
    this._page = page;
    let s = selector;
    if (options.hasText !== undefined) s += ` >> internal:has-text=${text(options.hasText, false)}`;
    if (options.hasNotText !== undefined)
      s += ` >> internal:has-not-text=${text(options.hasNotText, false)}`;
    if (options.has) s += ` >> internal:has=${JSON.stringify(options.has._selector)}`;
    if (options.hasNot) s += ` >> internal:has-not=${JSON.stringify(options.hasNot._selector)}`;
    if (options.visible !== undefined) s += ` >> visible=${options.visible ? 'true' : 'false'}`;
    this._selector = s;
  }

  toString() {
    return `locator(${JSON.stringify(this._selector)})`;
  }

  [Symbol.for('nodejs.util.inspect.custom')]() {
    return this.toString();
  }

  page() {
    return this._page;
  }

  locator(selectorOrLocator, options) {
    const next =
      typeof selectorOrLocator === 'string'
        ? selectorOrLocator
        : `internal:chain=${JSON.stringify(selectorOrLocator._selector)}`;
    return new Locator(this._page, `${this._selector} >> ${next}`, options);
  }

  filter(options) {
    return new Locator(this._page, this._selector, options);
  }

  first() {
    return new Locator(this._page, `${this._selector} >> nth=0`);
  }

  last() {
    return new Locator(this._page, `${this._selector} >> nth=-1`);
  }

  nth(index) {
    return new Locator(this._page, `${this._selector} >> nth=${index}`);
  }

  or(other) {
    return new Locator(
      this._page,
      `${this._selector} >> internal:or=${JSON.stringify(other._selector)}`,
    );
  }

  and(other) {
    return new Locator(
      this._page,
      `${this._selector} >> internal:and=${JSON.stringify(other._selector)}`,
    );
  }

  _timeout(options) {
    return options?.timeout ?? this._page._timeout;
  }

  /** Retries `attempt` until it returns something other than `{ wait }`, like Playwright's actions. */
  async _retry(what, options, attempt) {
    const deadline = Date.now() + this._timeout(options);
    for (let i = 0; ; i++) {
      const result = await attempt();
      if (!result || result.wait === undefined) return result;
      const reason = result.wait;
      if (Date.now() > deadline)
        throw new Error(
          `${what}: Timeout ${this._timeout(options)}ms exceeded.\n  ${this} — ${reason}`,
        );
      await sleep(backoff[Math.min(i, backoff.length - 1)]);
    }
  }

  async _pointer(what, options, states) {
    const selector = this._selector;
    const { position, force } = options ?? {};
    const result = await this._retry(what, options, () =>
      this._page._channel.run((pw, h, a) => h.pointerTarget(a.selector, a), {
        selector,
        states,
        position,
        force: !!force,
      }),
    );
    return result.point;
  }

  async click(options = {}) {
    const point = await this._pointer('locator.click', options, ['visible', 'enabled', 'stable']);
    if (options.trial) return;
    await this._page.mouse.click(point.x, point.y, options);
  }

  async dblclick(options = {}) {
    await this.click({ ...options, clickCount: 2 });
  }

  async hover(options = {}) {
    const point = await this._pointer('locator.hover', options, ['visible', 'stable']);
    await this._page.mouse.move(point.x, point.y);
  }

  async tap(options) {
    await this.click(options);
  }

  async dragTo(target, options = {}) {
    const from = await this._pointer(
      'locator.dragTo',
      { ...options, position: options.sourcePosition },
      ['visible', 'enabled', 'stable'],
    );
    await this._page.mouse.move(from.x, from.y);
    await this._page.mouse.down();
    const to = await target._pointer(
      'locator.dragTo',
      { ...options, position: options.targetPosition },
      ['visible', 'stable'],
    );
    await this._page.mouse.move(to.x, to.y, { steps: 5 });
    await this._page.mouse.up();
  }

  async fill(value, options = {}) {
    const selector = this._selector;
    await this._retry('locator.fill', options, () =>
      this._page._channel.run((pw, h, a) => h.fill(a.selector, a.value, a.force), {
        selector,
        value: String(value),
        force: !!options.force,
      }),
    );
  }

  async clear(options) {
    await this.fill('', options);
  }

  async focus(options) {
    const selector = this._selector;
    await this._retry('locator.focus', options, () =>
      this._page._channel.run((pw, h, a) => {
        const element = h.one(a, true);
        if (!element) return { wait: 'waiting for element' };
        const done = pw.focusNode(element);
        return done === 'done' ? { done } : { wait: 'element is not attached' };
      }, selector),
    );
  }

  async blur(options) {
    await this.evaluate((element) => element.blur(), undefined, options);
  }

  async press(key, options) {
    await this.focus(options);
    await this._page.keyboard.press(key, options);
  }

  async pressSequentially(value, options) {
    await this.focus(options);
    await this._page.keyboard.type(value, options);
  }

  async type(value, options) {
    await this.pressSequentially(value, options);
  }

  async setChecked(checked, options = {}) {
    const state = () =>
      this.evaluate(
        (element, w) => window.__dachstermPw.elementState(element, w).matches,
        'checked',
        options,
      );
    if ((await state()) === checked) return;
    await this.click(options);
    if (options.trial) return;
    if ((await state()) !== checked)
      throw new Error(`${this}: clicking the checkbox did not change its state`);
  }

  check(options) {
    return this.setChecked(true, options);
  }

  uncheck(options) {
    return this.setChecked(false, options);
  }

  async selectOption(values, options = {}) {
    const list = (Array.isArray(values) ? values : [values]).map((v) =>
      typeof v === 'string' ? { valueOrLabel: v } : v,
    );
    const selector = this._selector;
    const result = await this._retry('locator.selectOption', options, () =>
      this._page._channel.run(
        async (pw, h, a) => {
          const ready = await h.ready(a.selector, ['visible', 'enabled']);
          if (!ready.element) return ready;
          const selected = pw.selectOptions(ready.element, a.list);
          if (selected === 'error:notconnected') return { wait: 'element is not attached' };
          if (selected === 'error:optionsnotfound') return { wait: 'did not find some options' };
          return { selected };
        },
        { selector, list },
      ),
    );
    return result.selected;
  }

  async setInputFiles(files, options) {
    const payloads = (Array.isArray(files) ? files : [files]).map((file) =>
      typeof file === 'string'
        ? {
            name: path.basename(file),
            mimeType: 'application/octet-stream',
            buffer: readFileSync(file).toString('base64'),
          }
        : {
            name: file.name,
            mimeType: file.mimeType,
            buffer: Buffer.from(file.buffer).toString('base64'),
          },
    );
    const error = await this.evaluate(
      (element, p) => window.__dachstermPw.setInputFiles(element, p),
      payloads,
      options,
    );
    if (error) throw new Error(`${this}: ${error}`);
  }

  async dispatchEvent(type, eventInit = {}, options) {
    await this.evaluate(
      (element, a) => window.__dachstermPw.dispatchEvent(element, a.type, a.eventInit),
      { type, eventInit },
      options,
    );
  }

  async scrollIntoViewIfNeeded(options) {
    await this.evaluate(
      (element) => element.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
      undefined,
      options,
    );
  }

  /** `fn(element, arg)` once the element is attached, like Playwright's `locator.evaluate`. */
  async evaluate(fn, arg, options) {
    const selector = this._selector;
    const result = await this._retry('locator.evaluate', options, () =>
      this._page._channel.run(
        `async (pw, h, a) => {
          const element = h.one(a.selector, true);
          if (!element) return { wait: 'waiting for element' };
          return { value: await (${fn})(element, a.arg) };
        }`,
        { selector, arg },
      ),
    );
    return result.value;
  }

  async evaluateAll(fn, arg) {
    return this._page._channel.run(`async (pw, h, a) => (${fn})(h.query(a.selector), a.arg)`, {
      selector: this._selector,
      arg,
    });
  }

  innerText(options) {
    return this.evaluate((element) => element.innerText, undefined, options);
  }

  textContent(options) {
    return this.evaluate((element) => element.textContent, undefined, options);
  }

  inputValue(options) {
    return this.evaluate(
      (element) => {
        if (!('value' in element))
          throw new Error('Not an <input>, <textarea> or <select> element');
        return element.value;
      },
      undefined,
      options,
    );
  }

  getAttribute(name, options) {
    return this.evaluate((element, n) => element.getAttribute(n), name, options);
  }

  async boundingBox(options) {
    return this.evaluate(
      (element) => {
        const r = element.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      },
      undefined,
      options,
    );
  }

  count() {
    return this.evaluateAll((elements) => elements.length);
  }

  allTextContents() {
    return this.evaluateAll((elements) => elements.map((e) => e.textContent ?? ''));
  }

  allInnerTexts() {
    return this.evaluateAll((elements) => elements.map((e) => e.innerText));
  }

  async all() {
    const count = await this.count();
    return Array.from({ length: count }, (_, i) => this.nth(i));
  }

  _state(state) {
    return this._page._channel.run(
      (pw, h, a) => {
        const element = h.one(a.selector, true);
        if (!element) return a.state === 'hidden';
        return pw.elementState(element, a.state, true).matches;
      },
      { selector: this._selector, state },
    );
  }

  isVisible() {
    return this._state('visible');
  }

  isHidden() {
    return this._state('hidden');
  }

  isEnabled() {
    return this._state('enabled');
  }

  isDisabled() {
    return this._state('disabled');
  }

  isEditable() {
    return this._state('editable');
  }

  isChecked() {
    return this._state('checked');
  }

  async waitFor(options = {}) {
    const state = options.state ?? 'visible';
    await this._retry('locator.waitFor', options, async () => {
      const done = await this._page._channel.run(
        (pw, h, a) => {
          const element = h.one(a.selector, false);
          if (a.state === 'attached') return !!element;
          if (a.state === 'detached') return !element;
          if (!element) return a.state === 'hidden';
          return pw.elementState(element, a.state, true).matches;
        },
        { selector: this._selector, state },
      );
      return done ? null : { wait: `waiting for ${state}` };
    });
  }

  async screenshot(options = {}) {
    const box = await this.boundingBox(options);
    return this._page.screenshot({ ...options, clip: box });
  }

  /** What `expect(locator).toX()` calls; returns what Playwright's server would. */
  async _expect(expression, options) {
    const { signal, title, ...rest } = options;
    void signal;
    void title;
    const params = { ...rest, expression, selector: this._selector };
    const timeout = options.timeout ?? this._page._timeout;
    const deadline = Date.now() + timeout;
    const log = [`waiting for ${this}`];
    let last;
    for (let i = 0; ; i++) {
      try {
        last = await this._page._channel.run(async (pw, h, p) => {
          const isArray = p.expression === 'to.have.count' || p.expression.endsWith('.array');
          const elements = h.query(p.selector);
          if (!isArray && elements.length > 1)
            throw pw.strictModeViolationError(pw.parseSelector(p.selector), elements);
          if (!elements.length && !isArray) return { missing: true };
          // The test window never becomes the active one, where Playwright calls the focused
          // element `inactive`. Which element has the page's focus is what the checks ask.
          if (p.expression === 'to.be.focused') {
            const focused = elements[0].getRootNode().activeElement === elements[0];
            return { matches: focused, received: { value: focused ? 'focused' : 'inactive' } };
          }
          return await pw.expect(elements[0], p, elements, true);
        }, params);
      } catch (error) {
        // A strict mode violation or a bad selector does not retry, and the assertion fails.
        if (!(error instanceof PageError)) throw error;
        return { matches: options.isNot, log, errorMessage: error.message };
      }
      if (last.missing) last = missing(params);
      if (last.matches !== options.isNot) return { ...last, log };
      if (Date.now() > deadline) return { ...last, log, timedOut: true };
      await sleep(backoff[Math.min(i + 2, backoff.length - 1)]);
    }
  }
}
withGetters(Locator.prototype);

/** What Playwright's server decides when the locator resolves to nothing. */
function missing(o) {
  const e = o.expression;
  if (e === 'to.have.count') return { matches: o.expectedNumber === 0, received: { value: 0 } };
  if (e.endsWith('.array'))
    return { matches: (o.expectedText?.length ?? 0) === 0, received: { value: [] } };
  if (!o.isNot && (e === 'to.be.hidden' || e === 'to.be.detached')) return { matches: true };
  if (o.isNot && ['to.be.visible', 'to.be.attached', 'to.be.in.viewport'].includes(e))
    return { matches: false };
  return { matches: o.isNot, errorMessage: 'element(s) not found' };
}

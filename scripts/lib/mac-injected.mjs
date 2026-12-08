// Playwright's in-page script (selector engines, actionability, `expect`) for the macOS test
// channel. Playwright ships it as a string inside playwright-core; using the same script keeps
// `getByRole`, `toBeVisible` and the rest meaning exactly what they mean on Windows.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let cached;

/** The InjectedScript module source from the installed playwright-core. */
export function injectedSource() {
  if (cached) return cached;
  const bundle = readFileSync(require.resolve('playwright-core/lib/coreBundle'), 'utf8');
  const marker = 'src/generated/injectedScriptSource.ts"() {';
  const at = bundle.indexOf(marker);
  const start = at < 0 ? -1 : bundle.indexOf("= '", at) + 2;
  const end = start < 2 ? -1 : bundle.indexOf("';\n  }\n});", start) + 1;
  if (end < 1) throw new Error('playwright-core no longer bundles its injected script this way.');
  // The literal comes from the locked playwright-core package, not from a page.
  cached = new Function(`return ${bundle.slice(start, end)}`)();
  return cached;
}

/**
 * Runs in the page with Playwright's InjectedScript. One call does what Playwright's server does
 * between protocol round trips: resolve the locator, check actionability, find the hit point.
 */
export function pageHelpers(pw) {
  const query = (selector) => pw.querySelectorAll(pw.parseSelector(selector), document);
  const one = (selector, strict) => {
    const all = query(selector);
    if (strict && all.length > 1)
      throw pw.strictModeViolationError(pw.parseSelector(selector), all);
    return all[0] ?? null;
  };
  /** Where a pointer action lands: the first visible part of the element, inside the viewport. */
  const point = (element, position, block = 'nearest') => {
    element.scrollIntoView({ block, inline: block });
    const rects = [...element.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    const visible = rects.find(
      (r) => r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight,
    );
    if (!visible) return null;
    if (position) return { x: visible.left + position.x, y: visible.top + position.y };
    const left = Math.max(visible.left, 0);
    const top = Math.max(visible.top, 0);
    const right = Math.min(visible.right, innerWidth);
    const bottom = Math.min(visible.bottom, innerHeight);
    return { x: (left + right) / 2, y: (top + bottom) / 2 };
  };
  return {
    query,
    one,
    /** `{ point }` when a pointer action can happen now, `{ wait }` with the reason otherwise. */
    async pointerTarget(selector, { states, position, force, strict = true }) {
      const element = one(selector, strict);
      if (!element) return { wait: 'waiting for element' };
      if (!force) {
        const result = await pw.checkElementStates(element, states, true);
        if (result === 'error:notconnected') return { wait: 'element is not attached' };
        if (result) return { wait: `element is not ${result.missingState}` };
      }
      // Scrolled only as far as it must be, the element may lie under a bar that stays in view.
      // Playwright then tries the other places to scroll it to.
      let wait;
      for (const block of ['nearest', 'end', 'center', 'start']) {
        const target = point(element, position, block);
        if (!target) wait ??= 'element is outside of the viewport';
        else {
          const hit = force ? 'done' : pw.expectHitTarget(target, element);
          if (hit === 'done') return { point: target };
          wait ??= `${hit.hitTargetDescription} intercepts pointer events`;
        }
      }
      return { wait };
    },
    /** Playwright's `fill`: set the value directly, or select the text and insert like typing. */
    async fill(selector, value, force) {
      const element = one(selector, true);
      if (!element) return { wait: 'waiting for element' };
      if (!force) {
        const result = await pw.checkElementStates(
          element,
          ['visible', 'enabled', 'editable'],
          true,
        );
        if (result === 'error:notconnected') return { wait: 'element is not attached' };
        if (result) return { wait: `element is not ${result.missingState}` };
      }
      const filled = pw.fill(element, value);
      if (filled === 'error:notconnected') return { wait: 'element is not attached' };
      if (filled === 'needsinput') {
        // The browser's own editing command fires trusted input events, as typing does.
        if (value) document.execCommand('insertText', false, value);
        else document.execCommand('delete', false);
      }
      return { done: true };
    },
    async ready(selector, states, strict = true) {
      const element = one(selector, strict);
      if (!element) return { wait: 'waiting for element' };
      const result = await pw.checkElementStates(element, states, true);
      if (result === 'error:notconnected') return { wait: 'element is not attached' };
      if (result) return { wait: `element is not ${result.missingState}` };
      return { element };
    },
  };
}

/** Function body that installs the script and helpers once per page load. */
export function installBody() {
  const options = {
    isUnderTest: false,
    sdkLanguage: 'javascript',
    frameSeq: 0,
    testIdAttributeName: 'data-testid',
    stableRafCount: 1,
    browserName: 'webkit',
    shouldPrependErrorPrefix: false,
    isUtilityWorld: false,
    customEngines: [],
  };
  return `if (!window.__dachstermPw) {
    const module = {};
    ${injectedSource()}
    const pw = new (module.exports.InjectedScript())(globalThis, ${JSON.stringify(options)});
    window.__dachstermPw = pw;
    window.__dachstermHelpers = (${pageHelpers.toString()})(pw);
  }
  return 'installed';`;
}

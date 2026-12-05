// @vitest-environment jsdom
import type { Terminal } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';
import { attachHangulInput } from './hangulInput';

/** A keydown on xterm's textarea, as the Windows Korean input method delivers it. */
function press(key: string, keyCode: number, isComposing = false) {
  const host = document.createElement('div');
  const textarea = document.createElement('textarea');
  host.appendChild(textarea);
  const detach = attachHangulInput({ textarea, input: () => {} } as unknown as Terminal, host);
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, isComposing });
  Object.defineProperty(event, 'keyCode', { value: keyCode });
  textarea.dispatchEvent(event);
  detach();
  return event.defaultPrevented;
}

describe('the caret in xterm textarea', () => {
  it('stays put when an arrow or paging key moves the terminal cursor', () => {
    // Recorded: 한글, ← (keyCode 37 right after compositionend), 다 reached PowerShell as 글.
    for (const [key, code] of [
      ['ArrowLeft', 37],
      ['ArrowRight', 39],
      ['ArrowUp', 38],
      ['ArrowDown', 40],
      ['Home', 36],
      ['End', 35],
      ['PageUp', 33],
      ['PageDown', 34],
    ] as const)
      expect(press(key, code), key).toBe(true);
  });

  it('leaves keys the input method is handling, and typing, to their default', () => {
    expect(press('ArrowLeft', 229)).toBe(false);
    expect(press('ArrowLeft', 37, true)).toBe(false);
    expect(press('Process', 229)).toBe(false);
    expect(press('a', 65)).toBe(false);
    expect(press('Backspace', 8)).toBe(false);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CtrlVPaste } from './ctrlVPaste';

const key = (
  code: string,
  extra: Partial<Record<'shiftKey' | 'altKey' | 'metaKey', boolean>> = {},
) => ({
  ctrlKey: true,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  code,
  ...extra,
});

describe('CtrlVPaste', () => {
  let sent: number;
  let paste: CtrlVPaste;
  beforeEach(() => {
    vi.useFakeTimers();
    sent = 0;
    paste = new CtrlVPaste(() => sent++);
  });
  afterEach(() => vi.useRealTimers());

  it('attaches a clipboard holding only an image instead of sending ^V', () => {
    expect(paste.keydown(key('KeyV'), false)).toBe(true);
    expect(paste.paste(true)).toBe('image');
    vi.runAllTimers();
    expect(sent).toBe(0);
  });

  it('still sends ^V once when the clipboard has text', () => {
    paste.keydown(key('KeyV'), false);
    expect(paste.paste(false)).toBe('key');
    vi.runAllTimers();
    expect(sent).toBe(1);
  });

  it('sends ^V when no paste follows the key', () => {
    paste.keydown(key('KeyV'), false);
    vi.runAllTimers();
    expect(sent).toBe(1);
    expect(paste.paste(true)).toBeNull();
  });

  it('leaves other keys, macOS and other pastes alone', () => {
    expect(paste.keydown(key('KeyV'), true)).toBe(false);
    expect(paste.keydown(key('KeyV', { shiftKey: true }), false)).toBe(false);
    expect(paste.keydown(key('KeyV', { altKey: true }), false)).toBe(false);
    expect(paste.keydown(key('KeyC'), false)).toBe(false);
    expect(paste.keydown({ ...key('KeyV'), ctrlKey: false }, false)).toBe(false);
    expect(paste.paste(true)).toBeNull();
    vi.runAllTimers();
    expect(sent).toBe(0);
  });
});

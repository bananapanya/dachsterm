// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSetting, saveSetting } from './saveSetting';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('small settings in local storage', () => {
  it('reads back what was saved, and null for what was not', () => {
    saveSetting('dachsterm.leftWidth', '300');
    expect(readSetting('dachsterm.leftWidth')).toBe('300');
    expect(readSetting('dachsterm.sidebar')).toBeNull();
  });

  it('gives null instead of throwing when the store is blocked, so the app still starts', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(readSetting('dachsterm.sidebar')).toBeNull();
    expect(() => saveSetting('dachsterm.sidebar', 'false')).not.toThrow();
  });
});

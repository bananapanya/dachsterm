// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { chatPrefsKey, defaultPrefs, otherWay, readPrefs, styleDetail } from './chatPrefs';

describe('how chats look and send', () => {
  beforeEach(() => localStorage.clear());

  it('reads each saved setting by itself, and falls back for the ones it does not know', () => {
    expect(readPrefs()).toEqual(defaultPrefs);
    localStorage.setItem(chatPrefsKey, '{');
    expect(readPrefs()).toEqual(defaultPrefs);
    localStorage.setItem(
      chatPrefsKey,
      JSON.stringify({ width: 'huge', detail: 'compact', whileWorking: 'queue', sendKey: 1 }),
    );
    expect(readPrefs()).toEqual({ ...defaultPrefs, detail: 'compact', whileWorking: 'queue' });
  });

  it('gives the second key the way the first does not have', () => {
    expect(otherWay('steer')).toBe('queue');
    expect(otherWay('queue')).toBe('steer');
    expect(otherWay('interrupt')).toBe('queue');
  });

  it("describes the agent's own styles and leaves the user's without words", () => {
    expect(styleDetail('Explanatory')).not.toBe('');
    expect(styleDetail('My team style')).toBe('');
  });
});

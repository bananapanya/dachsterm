// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { chatPrefsKey, defaultPrefs, readPrefs, styleDetail } from './chatPrefs';

describe('how chats look and send', () => {
  beforeEach(() => localStorage.clear());

  it('reads each saved setting by itself, and falls back for the ones it does not know', () => {
    expect(readPrefs()).toEqual(defaultPrefs);
    localStorage.setItem(chatPrefsKey, '{');
    expect(readPrefs()).toEqual(defaultPrefs);
    // 1.1.0 also saved a usual way to send during a turn, which is no longer a setting.
    localStorage.setItem(
      chatPrefsKey,
      JSON.stringify({ width: 'huge', detail: 'compact', whileWorking: 'queue', sendKey: 1 }),
    );
    expect(readPrefs()).toEqual({ ...defaultPrefs, detail: 'compact' });
  });

  it("describes the agent's own styles and leaves the user's without words", () => {
    expect(styleDetail('Explanatory')).not.toBe('');
    expect(styleDetail('My team style')).toBe('');
  });
});

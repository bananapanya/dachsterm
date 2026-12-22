// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The system's appearance, which jsdom does not have. */
function systemAppearance(dark: boolean) {
  const listeners = new Set<() => void>();
  const media = {
    matches: dark,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal('matchMedia', () => media);
  return {
    turn(next: 'light' | 'dark') {
      media.matches = next === 'dark';
      for (const listener of listeners) listener();
    },
  };
}
/** The store reads storage and the system when it loads, so each test loads it anew. */
const load = () => import('./store');

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});
afterEach(() => vi.unstubAllGlobals());

describe('theme choice', () => {
  it('uses the saved theme whatever the system appearance while not following it', async () => {
    systemAppearance(true);
    localStorage.setItem('dachsterm.theme', 'pixel-light');
    const store = await load();
    expect(store.getCurrentTheme().id).toBe('pixel-light');
    expect(store.selectTheme('nord')).toBe(true);
    expect(store.getCurrentTheme().id).toBe('nord');
    expect(localStorage.getItem('dachsterm.theme')).toBe('nord');
    expect(localStorage.getItem('dachsterm.theme.dark')).toBeNull();
  });

  it('pairs the theme in use with its family for the other appearance', async () => {
    const system = systemAppearance(false);
    localStorage.setItem('dachsterm.theme', 'pixel-light');
    const store = await load();
    const seen: string[] = [];
    const unsubscribe = store.subscribeTheme(() => seen.push(store.getCurrentTheme().id));
    expect(store.setFollowSystem(true)).toBe(true);
    expect(store.getThemeChoice()).toMatchObject({
      followSystem: true,
      light: { id: 'pixel-light' },
      dark: { id: 'pixel-dark' },
      current: { id: 'pixel-light' },
    });
    expect(localStorage.getItem('dachsterm.theme.dark')).toBe('pixel-dark');
    // Turning it on changed what the settings show but not the theme on screen.
    expect(seen).toEqual(['pixel-light']);
    system.turn('dark');
    system.turn('light');
    expect(seen).toEqual(['pixel-light', 'pixel-dark', 'pixel-light']);
    unsubscribe();
  });

  it('picks a theme for its own appearance while following', async () => {
    const system = systemAppearance(false);
    const store = await load();
    const unsubscribe = store.subscribeTheme(() => {});
    store.setFollowSystem(true);
    // The default theme has no dark sibling, so it gets the standard dark theme.
    expect(store.getThemeChoice().dark.id).toBe('github-dark');
    store.selectTheme('dracula');
    expect(store.getCurrentTheme().id).toBe('pms-retro-light');
    expect(store.getThemeChoice().dark.id).toBe('dracula');
    store.selectTheme('retro-light');
    expect(store.getCurrentTheme().id).toBe('retro-light');
    system.turn('dark');
    expect(store.getCurrentTheme().id).toBe('dracula');
    unsubscribe();
  });

  it('keeps the theme on screen when following is turned off', async () => {
    systemAppearance(true);
    const store = await load();
    store.setFollowSystem(true);
    store.selectTheme('nord');
    expect(store.getCurrentTheme().id).toBe('nord');
    store.setFollowSystem(false);
    expect(store.getThemeChoice()).toMatchObject({ followSystem: false, current: { id: 'nord' } });
    expect(localStorage.getItem('dachsterm.theme')).toBe('nord');
  });

  it('restores both picks and ignores one saved for the wrong appearance', async () => {
    systemAppearance(true);
    localStorage.setItem('dachsterm.theme', 'gruvbox-light');
    localStorage.setItem('dachsterm.theme.followSystem', 'true');
    localStorage.setItem('dachsterm.theme.light', 'dracula');
    localStorage.setItem('dachsterm.theme.dark', 'nord');
    const store = await load();
    expect(store.getThemeChoice()).toMatchObject({
      light: { id: 'gruvbox-light' },
      dark: { id: 'nord' },
      current: { id: 'nord' },
    });
  });

  it('follows a change made in another window', async () => {
    systemAppearance(false);
    const store = await load();
    const unsubscribe = store.subscribeTheme(() => {});
    localStorage.setItem('dachsterm.theme.followSystem', 'true');
    localStorage.setItem('dachsterm.theme.light', 'pixel-pocket');
    window.dispatchEvent(new StorageEvent('storage', { key: 'dachsterm.theme.light' }));
    expect(store.getCurrentTheme().id).toBe('pixel-pocket');
    unsubscribe();
  });

  it('applies a pick in this window when storage refuses it', async () => {
    systemAppearance(false);
    const store = await load();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Unavailable', 'QuotaExceededError');
    });
    expect(store.setFollowSystem(true)).toBe(false);
    expect(store.selectTheme('pixel-light')).toBe(false);
    expect(store.getCurrentTheme().id).toBe('pixel-light');
    setItem.mockRestore();
  });
});

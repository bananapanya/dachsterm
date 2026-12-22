import { useSyncExternalStore } from 'react';
import type { ThemeDefinition } from './contract';
import { getCurrentTheme, subscribeTheme } from './store';

// A Latin and a Hangul letter: the faces of both scripts are the ones worth waiting for.
const sample = 'a가';

/** Loads the theme's bundled faces. Null when every face it names is ready or comes with the OS. */
export function pendingThemeFonts(theme: ThemeDefinition): Promise<unknown> | null {
  if (!('fonts' in document)) return null;
  const { ui, mono } = theme.foundations.font;
  const fonts = [`12px ${ui}`, `bold 12px ${ui}`, `12px ${mono}`];
  try {
    if (fonts.every((font) => document.fonts.check(font, sample))) return null;
  } catch {
    // A family list the browser cannot parse has nothing to wait for.
    return null;
  }
  return Promise.allSettled(fonts.map((font) => document.fonts.load(font, sample)));
}

let loads = 0;
const listeners = new Set<() => void>();
let unsubscribeTheme = () => {};
function watch() {
  void pendingThemeFonts(getCurrentTheme())?.then(() => {
    loads += 1;
    for (const listener of listeners) listener();
  });
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    unsubscribeTheme = subscribeTheme(watch);
    watch();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) unsubscribeTheme();
  };
}

/**
 * Changes when a bundled face of the selected theme finishes loading. The terminal, the editor and
 * canvases measure glyphs when a font is set, so they measure the fallback while the face is on
 * its way. Name this in an effect's dependencies to measure again.
 */
export function useThemeFontLoads() {
  return useSyncExternalStore(subscribe, () => loads);
}

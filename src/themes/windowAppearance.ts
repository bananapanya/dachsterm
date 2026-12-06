import { call, desktop } from '../lib/ipc';
import { getAppearance, subscribeAppearance, transparentColor } from './appearance';
import { getCurrentTheme, subscribeTheme } from './store';
import { trackGlassHighlight } from './glassHighlight';

/** Installed once per webview, before React mounts, including newly detached windows. */
export function installWindowAppearance() {
  let nativeGlass: boolean | undefined;
  let pending = Promise.resolve();
  let stopHighlight: (() => void) | undefined;
  const root = document.documentElement;
  function apply() {
    const { glass, transparency } = getAppearance();
    const theme = getCurrentTheme();
    const { surface } = theme.color;
    root.dataset.glass = String(glass);
    if (glass && !stopHighlight) stopHighlight = trackGlassHighlight();
    if (!glass && stopHighlight) {
      stopHighlight();
      stopHighlight = undefined;
    }
    for (const key of ['app', 'panel', 'subtle', 'header'] as const)
      root.style.setProperty('--window-' + key, transparentColor(surface[key], transparency));
    root.style.setProperty(
      '--window-terminal',
      transparentColor(theme.terminal.background, transparency),
    );
    // Only the visible surface should paint its background. Opaque ancestors would hide the desktop.
    root.dataset.transparent = String(transparency > 0);
    if (transparency) {
      root.style.setProperty('--window-underlay', 'transparent');
      // Lines and scrollbars take the same share, mixed in CSS from their own tokens.
      root.style.setProperty('--window-opacity', `${100 - transparency}%`);
    } else {
      root.style.removeProperty('--window-underlay');
      root.style.removeProperty('--window-opacity');
    }
    if (desktop && nativeGlass !== glass) {
      nativeGlass = glass;
      pending = pending.then(async () => {
        if (nativeGlass !== glass) return;
        try {
          await call('window_glass', { enabled: glass });
          root.dataset.nativeGlass = String(glass);
        } catch {
          // Keep the in-app material usable if the native compositor is unavailable.
          root.dataset.nativeGlass = 'unavailable';
        }
      });
    }
  }
  const unsubAppearance = subscribeAppearance(apply);
  const unsubTheme = subscribeTheme(apply);
  apply();
  return () => {
    unsubAppearance();
    unsubTheme();
    stopHighlight?.();
  };
}

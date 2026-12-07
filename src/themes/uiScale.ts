import { getCurrentWebview } from '@tauri-apps/api/webview';
import { desktop } from '../lib/ipc';
import { isMac } from '../lib/platform';
import { readSetting, saveSetting } from '../lib/saveSetting';

/** The sizes the whole app can be drawn at, in percent. The terminal's font size is on top of it. */
export const uiScales = [90, 100, 110, 125, 150] as const;
export type UiScale = (typeof uiScales)[number];
const key = 'dachsterm.uiScale';

const read = (): UiScale => uiScales.find((scale) => String(scale) === readSetting(key)) ?? 100;
let current = read();
const listeners = new Set<() => void>();

export const getUiScale = () => current;
export function subscribeUiScale(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * Physical pixels in one CSS pixel. WebView2 counts the zoom in `devicePixelRatio`; WKWebView's
 * page zoom leaves it alone.
 */
export const pixelScale = () => window.devicePixelRatio * (isMac ? current / 100 : 1);

function apply() {
  if (!desktop) return;
  // The webview's own zoom, so text, icons and hit areas grow together. A refusal leaves 100%.
  void getCurrentWebview()
    .setZoom(current / 100)
    .catch(() => {});
}

export function setUiScale(scale: UiScale) {
  if (scale === current) return;
  current = scale;
  saveSetting(key, String(scale));
  apply();
  for (const listener of listeners) listener();
}

/** Installed once per webview before React mounts, so a detached window follows the main one. */
export function installUiScale() {
  if (current !== 100) apply();
  const sync = (event: StorageEvent) => {
    if (event.key !== null && event.key !== key) return;
    current = read();
    apply();
    for (const listener of listeners) listener();
  };
  window.addEventListener('storage', sync);
  return () => window.removeEventListener('storage', sync);
}

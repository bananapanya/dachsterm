import { readSetting } from '../lib/saveSetting';

export type WindowAppearance = { glass: boolean; transparency: number };
const keys = {
  glass: 'dachsterm.appearance.glass',
  transparency: 'dachsterm.appearance.transparency',
};
function readAppearance(): WindowAppearance {
  const raw = readSetting(keys.transparency);
  return {
    glass: readSetting(keys.glass) === 'true',
    transparency: raw && /^(?:100|[1-9]?\d)$/.test(raw) ? Number(raw) : 0,
  };
}
let current = readAppearance();
export const getAppearance = () => current;
export const hasTransparentBackground = () => current.transparency > 0;
const listeners = new Set<() => void>();
function update(next: WindowAppearance) {
  if (current.glass === next.glass && current.transparency === next.transparency) return;
  current = next;
  for (const listener of listeners) listener();
}
function sync(event: StorageEvent) {
  if (event.key === null || Object.values(keys).includes(event.key)) update(readAppearance());
}
export function subscribeAppearance(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener('storage', sync);
    update(readAppearance());
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', sync);
  };
}
export function setAppearance<K extends keyof WindowAppearance>(
  key: K,
  value: WindowAppearance[K],
) {
  update({ ...current, [key]: value });
  try {
    localStorage.setItem(keys[key], String(value));
    return true;
  } catch {
    return false;
  }
}

/** Palette colors are six-digit hex. Keep their RGB channels for xterm's contrast calculations. */
export function transparentColor(color: string, percent: number) {
  return percent === 0
    ? color
    : color +
        Math.round(255 * (1 - percent / 100))
          .toString(16)
          .padStart(2, '0');
}

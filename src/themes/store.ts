import { readSetting } from '../lib/saveSetting';
import type { ThemeDefinition } from './contract';
import { getTheme, themeFor, themes } from './registry';

export const themeStorageKey = 'dachsterm.theme';
const followKey = 'dachsterm.theme.followSystem';
const slotKeys = { light: 'dachsterm.theme.light', dark: 'dachsterm.theme.dark' } as const;
type Scheme = ThemeDefinition['colorScheme'];

export type ThemeChoice = {
  /** Whether the theme changes with the system's light or dark appearance. */
  followSystem: boolean;
  /** The theme for each appearance while following the system. */
  light: ThemeDefinition;
  dark: ThemeDefinition;
  /** The theme in use: `light` or `dark` while following, otherwise the one picked. */
  current: ThemeDefinition;
};

const systemDark =
  typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;

/** The theme saved for an appearance, or the one nearest to `fixed` when none fits. */
function slot(scheme: Scheme, fixed: ThemeDefinition) {
  const id = readSetting(slotKeys[scheme]);
  return (
    themes.find((theme) => theme.id === id && theme.colorScheme === scheme) ??
    themeFor(scheme, fixed)
  );
}
function choose(followSystem: boolean, fixed: ThemeDefinition, slots = {} as Partial<ThemeChoice>) {
  const light = slots.light ?? slot('light', fixed);
  const dark = slots.dark ?? slot('dark', fixed);
  const current = followSystem ? (systemDark?.matches ? dark : light) : fixed;
  return { followSystem, light, dark, current };
}
/** While following, `fixed` is where turning it off would return to before a theme is shown. */
function read(): ThemeChoice {
  return choose(readSetting(followKey) === 'true', getTheme(readSetting(themeStorageKey)));
}
function save(entries: Record<string, string>) {
  try {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

let choice = read();
const listeners = new Set<() => void>();
export const getCurrentTheme = () => choice.current;
export const getThemeChoice = () => choice;
function update(next: ThemeChoice) {
  const same = (Object.keys(next) as (keyof ThemeChoice)[]).every(
    (key) => next[key] === choice[key],
  );
  if (same) return;
  choice = next;
  for (const listener of listeners) listener();
}
function sync(event: StorageEvent) {
  const watched = [themeStorageKey, followKey, slotKeys.light, slotKeys.dark];
  if (event.key === null || watched.includes(event.key)) update(read());
}
/** The system changed its appearance: the same choice now points at the other theme. */
function follow() {
  update(choose(choice.followSystem, choice.current, choice));
}
export function subscribeTheme(listener: () => void) {
  if (!listeners.size) {
    window.addEventListener('storage', sync);
    systemDark?.addEventListener('change', follow);
    // Catch changes between opening the window and React subscribing.
    update(read());
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener('storage', sync);
      systemDark?.removeEventListener('change', follow);
    }
  };
}
/**
 * Picks a theme: the one in use, or while following the system the one for its own appearance.
 * Applies in this window even if storage is unavailable; reports persistence failure to the UI.
 */
export function selectTheme(id: string): boolean {
  const theme = getTheme(id);
  if (!choice.followSystem) {
    const saved = save({ [themeStorageKey]: theme.id });
    update(choose(false, theme));
    return saved;
  }
  const saved = save({ [slotKeys[theme.colorScheme]]: theme.id });
  update(choose(true, theme, { ...choice, [theme.colorScheme]: theme }));
  return saved;
}
/** Turning it on keeps the theme in use for its appearance; turning it off keeps it for both. */
export function setFollowSystem(followSystem: boolean): boolean {
  const { current } = choice;
  if (!followSystem) {
    const saved = save({ [followKey]: 'false', [themeStorageKey]: current.id });
    update(choose(false, current));
    return saved;
  }
  const next = choose(true, current, { [current.colorScheme]: current });
  const saved = save({
    [followKey]: 'true',
    [slotKeys.light]: next.light.id,
    [slotKeys.dark]: next.dark.id,
  });
  update(next);
  return saved;
}

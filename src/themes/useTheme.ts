import { useLayoutEffect, useSyncExternalStore } from 'react';
import { applyTheme } from './adapters/css';
import { getCurrentTheme, getThemeChoice, subscribeTheme } from './store';
export function useTheme() {
  const theme = useSyncExternalStore(subscribeTheme, getCurrentTheme);
  useLayoutEffect(() => {
    applyTheme(theme);
  }, [theme]);
  return theme;
}
/** What the user picked, for the settings. Everything else needs only `useTheme`. */
export function useThemeChoice() {
  return useSyncExternalStore(subscribeTheme, getThemeChoice);
}

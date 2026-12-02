import { useSyncExternalStore } from 'react';

/**
 * A setting kept in `localStorage` that every part of the window sees change at once. Storage
 * events reach other windows only, so a change made here notifies this window's listeners itself.
 * `read` checks what was saved and falls back to a default; it runs once, on first use.
 */
export function storedValue<T>(key: string, read: () => T) {
  let current: T | undefined;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const get = () => (current === undefined ? (current = read()) : current);
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  // Absent in unit tests that run without a DOM.
  globalThis.window?.addEventListener('storage', (event) => {
    if (event.key !== key && event.key !== null) return;
    current = read();
    notify();
  });
  return {
    get,
    subscribe,
    /** Applies at once. A full or blocked store only loses the value at the next start. */
    set(next: T) {
      current = next;
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // The value still holds until the app closes.
      }
      notify();
    },
    use: () => useSyncExternalStore(subscribe, get),
  };
}

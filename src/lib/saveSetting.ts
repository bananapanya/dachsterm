/** Remembers a small convenience. A full or blocked store only forgets it. */
export function saveSetting(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The setting still applies for this run; only the next start loses it.
  }
}

/** A small convenience saved before, or null when there is none or the store cannot be read. */
export function readSetting(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    // A blocked store starts the app with defaults instead of failing to start it.
    return null;
  }
}

/** Recent folders per place: a saved session's ID, or a local shell's. */
type RecentStore = Record<string, string[]>;

const storageKey = 'dachsterm.files.recent';
const perPlace = 10;
/** Places beyond this lose the one used longest ago, so the setting cannot grow without end. */
const places = 50;

/** The saved value, keeping only what has the right shape. */
export function parseRecent(raw: string | null): RecentStore {
  let value: unknown;
  try {
    value = JSON.parse(raw ?? '{}');
  } catch {
    return {};
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const store: RecentStore = {};
  for (const [place, folders] of Object.entries(value)) {
    if (!Array.isArray(folders)) continue;
    const kept = folders.filter(
      (f): f is string => typeof f === 'string' && !!f && f.length <= 4096,
    );
    if (kept.length) store[place] = kept.slice(0, perPlace);
  }
  return store;
}

/** The store with `folder` first for `place`. The place moves to the end, as used last. */
export function withRecent(store: RecentStore, place: string, folder: string): RecentStore {
  const rest = Object.fromEntries(Object.entries(store).filter(([key]) => key !== place));
  const folders = [folder, ...(store[place] ?? []).filter((f) => f !== folder)].slice(0, perPlace);
  const entries = [...Object.entries(rest), [place, folders] as const];
  return Object.fromEntries(entries.slice(-places));
}

function read() {
  try {
    return parseRecent(localStorage.getItem(storageKey));
  } catch {
    // Storage may be unavailable; the list is only a convenience.
    return {};
  }
}

export const recentFolders = (place: string) => read()[place] ?? [];

export function rememberFolder(place: string, folder: string) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(withRecent(read(), place, folder)));
  } catch {
    // A full or blocked storage loses this entry and nothing else.
  }
}

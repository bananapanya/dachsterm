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

/**
 * What an empty address bar offers: the open workspace's named folders of this place first, as
 * "name · path", then the recent folders. A path shows once, and the folder on screen not at all.
 */
export function folderChoices(
  named: readonly { name: string; path: string }[],
  recent: readonly string[],
  current: string,
) {
  const seen = new Set([current]);
  const once = (path: string) => !seen.has(path) && !!seen.add(path);
  return [
    ...named
      .filter((f) => once(f.path))
      .map((f) => ({ label: `${f.name} · ${f.path}`, text: f.path })),
    ...recent.filter(once).map((folder) => ({ label: folder, text: folder })),
  ];
}

export function rememberFolder(place: string, folder: string) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(withRecent(read(), place, folder)));
  } catch {
    // A full or blocked storage loses this entry and nothing else.
  }
}

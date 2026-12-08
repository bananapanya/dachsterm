import { call, desktop } from '../../lib/ipc';

/** Mirrors `install_location::Misplaced` in the backend. */
export type Misplaced = {
  source: string;
  replaces: boolean;
  installedVersion: string | null;
};

const ignoredKey = 'dachsterm.installLocation.ignored';

/**
 * The place a "do not ask again" answer is kept for. macOS runs an app opened from the download
 * folder from a new random folder each time, so all of those count as one place.
 */
export function locationKey(source: string): string {
  return source.includes('/AppTranslocation/') ? 'app-translocation' : source;
}

function readIgnored(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(ignoredKey) ?? '[]');
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function isIgnored(source: string): boolean {
  return readIgnored().includes(locationKey(source));
}

export function ignore(source: string) {
  const key = locationKey(source);
  const ignored = readIgnored().filter((item) => item !== key);
  try {
    localStorage.setItem(ignoredKey, JSON.stringify([...ignored, key].slice(-20)));
  } catch {
    // Without storage the question comes back on the next start, which is harmless.
  }
}

let asked = false;

/**
 * The place to move out of, unless the app runs where it belongs or the user said not to ask.
 * Asks once per start, even if the header that shows the question mounts again.
 */
export async function misplacedApp(): Promise<Misplaced | null> {
  if (!desktop || asked) return null;
  asked = true;
  const misplaced = await call<Misplaced | null>('install_location_status');
  return misplaced && !isIgnored(misplaced.source) ? misplaced : null;
}

/** Moves the app and restarts it from the Applications folder; resolves only when that failed. */
export const moveToApplications = () => call('install_location_move');

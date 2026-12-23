import { readSetting, saveSetting } from '../../../lib/saveSetting';

const KEY = 'dachsterm.api.environments';
const LIMIT = 64;

/** The environment last chosen for each collection folder, as saved by an earlier run. */
export function rememberedEnvironments(): Map<string, string> {
  try {
    const stored: unknown = JSON.parse(readSetting(KEY) ?? '{}');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return new Map();
    return new Map(
      Object.entries(stored)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && !!entry[1])
        .slice(-LIMIT),
    );
  } catch {
    // Unreadable text is someone else's or damaged; start with nothing chosen.
    return new Map();
  }
}

export function rememberEnvironment(root: string, name: string) {
  const all = rememberedEnvironments();
  all.delete(root);
  if (name) all.set(root, name);
  saveSetting(KEY, JSON.stringify(Object.fromEntries([...all].slice(-LIMIT))));
}

/**
 * The remembered choice to bring back once a collection's environments are known. A production
 * environment is not brought back: after a restart it is chosen again by hand.
 */
export function restorable(
  name: string | undefined,
  environments: { name: string; production?: boolean }[],
) {
  return name && environments.some((e) => e.name === name && !e.production) ? name : '';
}

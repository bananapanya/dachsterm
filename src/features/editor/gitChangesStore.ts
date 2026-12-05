import { useSyncExternalStore } from 'react';
import { readSetting, saveSetting } from '../../lib/saveSetting';

// Whether file tabs mark lines changed against Git (GV.2), for every tab at once as line authors
// (GV.3) and the editor's other view choices are.

const KEY = 'dachsterm.gitChanges.shown';

let shown: boolean | null = null;
const listeners = new Set<() => void>();

/** On until the user turns it off: it reads Git's copy once per open and save, not per key. */
export function getChangesShown() {
  return (shown ??= readSetting(KEY) !== 'off');
}

export function setChangesShown(next: boolean) {
  shown = next;
  saveSetting(KEY, next ? 'on' : 'off');
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const useChangesShown = () => useSyncExternalStore(subscribe, getChangesShown);

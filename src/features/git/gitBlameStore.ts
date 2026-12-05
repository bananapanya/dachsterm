import { useSyncExternalStore } from 'react';
import { readSetting, saveSetting } from '../../lib/saveSetting';

// Whether file tabs show line authors (GV.3), for every tab at once as the editor's other view
// choices are, and what each tab tells the status bar about them.

const KEY = 'dachsterm.gitBlame.shown';

let shown: boolean | null = null;
const shownListeners = new Set<() => void>();

/** Off until the user turns it on: reading authors runs Git, on a server too. */
export function getBlameShown() {
  return (shown ??= readSetting(KEY) === 'on');
}

export function setBlameShown(next: boolean) {
  shown = next;
  saveSetting(KEY, next ? 'on' : 'off');
  shownListeners.forEach((listener) => listener());
}

function subscribeShown(listener: () => void) {
  shownListeners.add(listener);
  return () => void shownListeners.delete(listener);
}

export const useBlameShown = () => useSyncExternalStore(subscribeShown, getBlameShown);

/** What the status bar shows for a file tab's line authors. `open` shows the line's commit. */
export type BlameStatus = {
  text: string;
  title: string;
  open?: (anchor: DOMRect) => void;
};

const statuses = new Map<string, BlameStatus>();
const statusListeners = new Set<() => void>();

export function setBlameStatus(id: string, status: BlameStatus | null) {
  const old = statuses.get(id);
  if (old?.text === status?.text && old?.title === status?.title && old?.open === status?.open)
    return;
  if (status) statuses.set(id, status);
  else statuses.delete(id);
  statusListeners.forEach((listener) => listener());
}

function subscribeStatus(listener: () => void) {
  statusListeners.add(listener);
  return () => void statusListeners.delete(listener);
}

export const useBlameStatus = (id: string) =>
  useSyncExternalStore(subscribeStatus, () => statuses.get(id));

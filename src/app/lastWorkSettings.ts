import { useSyncExternalStore } from 'react';
import { readSetting, saveSetting } from '../lib/saveSetting';

/**
 * What the app does with the last work when it starts (AW.12): open it at once, offer it on the
 * start screen, or neither. Continuing agents can be turned off on its own, leaving tabs and
 * folders. Both default on, as the user chose.
 */
export type LastWorkStart = 'restore' | 'ask' | 'off';
export type LastWorkSettings = { start: LastWorkStart; agents: boolean };

const startKey = 'dachsterm.lastWork.start';
const agentsKey = 'dachsterm.lastWork.agents';
export const lastWorkStarts: readonly LastWorkStart[] = ['restore', 'ask', 'off'];

const isStart = (value: unknown): value is LastWorkStart =>
  lastWorkStarts.includes(value as LastWorkStart);

/** The saved settings; a missing or unknown value reads as the default. */
export function readLastWorkSettings(): LastWorkSettings {
  const start = readSetting(startKey);
  return { start: isStart(start) ? start : 'restore', agents: readSetting(agentsKey) !== 'false' };
}

const listeners = new Set<() => void>();
let current = readLastWorkSettings();

export function saveLastWorkSettings(next: LastWorkSettings) {
  saveSetting(startKey, next.start);
  saveSetting(agentsKey, String(next.agents));
  current = { ...next };
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => current;

export const useLastWorkSettings = () => useSyncExternalStore(subscribe, snapshot);

import { useEffect, useSyncExternalStore } from 'react';

/**
 * The agent monitor's running sessions, as much as other parts of the window use: the Git view's
 * worktree rows show the ones working inside each worktree. The monitor reads only while its tab
 * is shown, so this holds its latest reading while it does and nothing otherwise.
 */
export type RunningAgent = {
  /** `<machine>/<sessionId>`: the same across readings. */
  key: string;
  /** `local`, `wsl:<distribution>` or `ssh:<connectionId>`. */
  machine: string;
  sessionId: string;
  name: string;
  cwd: string | null;
};

let current: readonly RunningAgent[] | null = null;
const listeners = new Set<() => void>();

function publish(next: readonly RunningAgent[] | null) {
  if (next === current) return;
  current = next;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => current;

/** The monitor's latest sessions, or null while the monitor is not reading. */
export const useRunningAgents = () => useSyncExternalStore(subscribe, snapshot);
/** The same outside a component, such as a restore asking which sessions still run (AW.12). */
export const runningAgentsNow = snapshot;

/**
 * Shares the monitor's sessions while it reads them. Null, and the monitor closing, take them
 * back, so nothing stale is shown as running.
 */
export function useShareRunningAgents(sessions: readonly RunningAgent[] | null | undefined) {
  useEffect(() => {
    publish(sessions ?? null);
  }, [sessions]);
  useEffect(() => () => publish(null), []);
}

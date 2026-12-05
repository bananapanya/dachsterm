import type { Snapshot } from './types';

/**
 * Claude Code's and Codex's usage limits, apart: a monitor reading's, and what the light reading
 * `agent_monitor_usage` returns while the monitor does not read.
 */
export type AccountUsage = Pick<Snapshot, 'usage' | 'codexUsage'>;

/**
 * The usage numbers of each monitor reading, for the limit alerts (AW.8). While the monitor reads,
 * its numbers count, servers included; the alerts read on their own only when it has not.
 */
export type UsageReading = AccountUsage & { at: number };

const listeners = new Set<(reading: UsageReading) => void>();
let last: UsageReading | null = null;

export function publishUsage(reading: UsageReading) {
  last = reading;
  listeners.forEach((listener) => listener(reading));
}

/** The monitor's latest reading, or null before its first. */
export const lastMonitorUsage = () => last;

export function watchUsage(listener: (reading: UsageReading) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

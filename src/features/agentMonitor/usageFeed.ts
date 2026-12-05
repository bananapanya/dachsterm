import type { UsageView } from './types';

/**
 * The usage numbers of each monitor reading, for the limit alerts (AW.8). While the monitor reads,
 * its numbers count, servers included; the alerts read on their own only when it has not.
 */
export type UsageReading = { usage: UsageView; at: number };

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

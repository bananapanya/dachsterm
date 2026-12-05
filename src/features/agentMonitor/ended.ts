import type { EndedView, SessionView } from './types';

/** Ended sessions shown per machine, and how far back (design decision: 20 and 7 days). */
export const ENDED_PER_MACHINE = 20;
export const ENDED_MS = 7 * 86_400_000;

/**
 * The ended sessions to show, newest first (by machine when as new, so this PC comes before a WSL
 * distribution that sees the same file): per machine the newest twenty written within a week.
 * A session running now is left out at once, though the listing is read only every half minute:
 * continuing one moves it to the table above.
 */
export function pickEnded(
  ended: readonly EndedView[],
  live: readonly Pick<SessionView, 'sessionId'>[],
  now: number,
): EndedView[] {
  const running = new Set(live.map((s) => s.sessionId));
  const shown = new Map<string, number>();
  return [...ended]
    .sort((a, b) => b.modified - a.modified || a.key.localeCompare(b.key))
    .filter((e) => {
      if (running.has(e.sessionId) || now - e.modified > ENDED_MS) return false;
      const count = shown.get(e.machine) ?? 0;
      shown.set(e.machine, count + 1);
      return count < ENDED_PER_MACHINE;
    });
}

/** The name of an ended session's row: the last part of its folder. */
export function endedName(ended: Pick<EndedView, 'cwd' | 'sessionId'>) {
  const folder = ended.cwd
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop();
  return folder || ended.sessionId.slice(0, 8);
}

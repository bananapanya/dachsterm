import type { AgentProgram } from '../../lib/agentResume';
import type { LimitWindow } from './types';

/**
 * Whose five-hour limit a reading is: the program and the machine it was read on. `machine` is
 * empty for the account-wide numbers the monitor shows, the newest of every machine it reads.
 */
export type LimitSource = { program: AgentProgram; machine: string };

export type LimitLevel = 'under' | 'high' | 'reached';
/** What was last seen of one source: its level and when that window resets. */
type Seen = { level: LimitLevel; resetsAt: number | null };
export type LimitMemory = ReadonlyMap<string, Seen>;

/** Past 90% the limit is near; at 100% it is reached. */
export const HIGH_PERCENT = 90;
export const FULL_PERCENT = 100;

export type LimitEvent =
  | { kind: 'high' | 'reached'; source: LimitSource; percent: number; resetsAt: number | null }
  | { kind: 'reset'; source: LimitSource };

const rank: Record<LimitLevel, number> = { under: 0, high: 1, reached: 2 };

export const limitKey = (source: LimitSource) => `${source.program}\n${source.machine}`;

const levelOf = (percent: number): LimitLevel =>
  percent >= FULL_PERCENT ? 'reached' : percent >= HIGH_PERCENT ? 'high' : 'under';

/**
 * Turns one reading into the events worth telling: crossing 90%, reaching the limit, and the reset
 * after reaching it. Each is told once; a crossing is told again only after the window resets.
 * The first reading of a source is taken as it stands, since no crossing was seen. A reading with
 * no numbers is no event: only the time passing a known reset ends a reached limit then.
 */
export function limitEvents(
  memory: LimitMemory,
  source: LimitSource,
  window: LimitWindow | null,
  now: number,
): { memory: LimitMemory; events: LimitEvent[] } {
  const key = limitKey(source);
  const before = memory.get(key);
  let seen = before;
  const events: LimitEvent[] = [];
  const reset = () => {
    if (seen?.level === 'reached') events.push({ kind: 'reset', source });
    seen = { level: 'under', resetsAt: null };
  };
  if (seen?.resetsAt != null && now >= seen.resetsAt) reset();
  if (window) {
    const level = levelOf(window.usedPercentage);
    const { resetsAt } = window;
    if (!seen) seen = { level, resetsAt };
    else {
      // Use only grows within a window: a lower reading is a new window, unless both say when
      // theirs resets and it is the same one, such as another machine's older copy.
      const later = resetsAt !== null && seen.resetsAt !== null && resetsAt > seen.resetsAt;
      const fell =
        rank[level] < rank[seen.level] && (later || resetsAt === null || seen.resetsAt === null);
      if (later || fell) reset();
      const last = seen as Seen;
      if (rank[level] > rank[last.level] && level !== 'under')
        events.push({ kind: level, source, percent: window.usedPercentage, resetsAt });
      if (rank[level] >= rank[last.level]) seen = { level, resetsAt: resetsAt ?? last.resetsAt };
    }
  }
  if (!seen || (before && seen.level === before.level && seen.resetsAt === before.resetsAt))
    return { memory, events };
  return { memory: new Map(memory).set(key, seen), events };
}

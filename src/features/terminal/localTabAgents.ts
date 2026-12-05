import { call } from '../../lib/ipc';
import { terminalPreferences } from './preferences';
import type { AgentSessionRef, ProgramEstimate, ProgramStatus } from './programStatus';

/**
 * A state for an agent in one of this PC's tabs that reports nothing to the terminal (AW.2):
 * Claude Code under the system's ConPTY never hears the app's answer to its status query, and
 * Codex has no status report at all. The backend ties each running agent to the tab whose shell it
 * runs under and reads what the agent's own files say (`local_tab_agents`): Claude Code's session
 * file, or for Codex (`program: 'codex'`) whether its rollout's last turn has ended, as busy or
 * idle.
 */
export type TabAgent = AgentSessionRef & {
  /** The tab's terminal ID. */
  id: string;
  /** What the agent wrote last. Older versions write none. */
  status: 'busy' | 'idle' | 'waiting' | null;
  waitingFor: string | null;
};

/** What one tab's estimate keeps between readings. */
export type EstimateMemory = {
  sessionId: string;
  status: TabAgent['status'];
  state: ProgramEstimate['state'] | null;
} | null;

/**
 * Busy is working and waiting is blocked. Idle is done only right after busy, and stays done until
 * something else happens; an agent that just started, or went idle another way, shows nothing. A
 * finished result outlives its agent, as a reported one outlives the program.
 */
export function estimateStep(before: EstimateMemory, found: TabAgent | null): EstimateMemory {
  if (!found) return before?.state === 'done' ? before : null;
  const same = before?.sessionId === found.sessionId ? before : null;
  const state =
    found.status === 'busy'
      ? 'working'
      : found.status === 'waiting'
        ? 'blocked'
        : found.status === 'idle' && (same?.status === 'busy' || same?.state === 'done')
          ? 'done'
          : null;
  return { sessionId: found.sessionId, status: found.status, state };
}

const interval = 2000;
const watching = new Map<string, (found: TabAgent | null) => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let reading = false;

/** The next reading, unless one is due or under way, or no tab is watched. */
function schedule() {
  if (timer === undefined && !reading && watching.size)
    timer = setTimeout(() => void read(), interval);
}

async function read() {
  timer = undefined;
  if (!watching.size) return;
  reading = true;
  let found: TabAgent[] | null;
  try {
    found = terminalPreferences().programStatus ? await call<TabAgent[]>('local_tab_agents') : [];
  } catch {
    // A failed reading changes nothing shown; the next one may succeed.
    found = null;
  } finally {
    reading = false;
  }
  if (found)
    for (const [id, take] of watching) take(found.find((agent) => agent.id === id) ?? null);
  schedule();
}

/** Readings run every two seconds while any local tab is watched, and stop with the last one. */
function watch(id: string, take: (found: TabAgent | null) => void) {
  watching.set(id, take);
  schedule();
  return () => {
    if (watching.get(id) === take) watching.delete(id);
    if (!watching.size && timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
}

/** One tab's link to the readings, from when its shell connects until it ends. */
export class LocalAgentLink {
  private memory: EstimateMemory = null;
  private stop?: () => void;
  constructor(private readonly status: ProgramStatus) {}
  /** Follows the terminal `id`, or nothing. A tab whose shell is not this PC's passes null. */
  follow(id: string | null) {
    this.stop?.();
    this.stop = undefined;
    this.memory = null;
    if (id) this.stop = watch(id, (found) => this.take(found));
  }
  /** One reading for this tab. */
  take(found: TabAgent | null) {
    this.memory = estimateStep(this.memory, found);
    const state = this.memory?.state;
    const detail = state === 'blocked' ? (found?.waitingFor ?? '') : '';
    this.status.estimate(
      state ? { state, detail } : null,
      found && { program: found.program, sessionId: found.sessionId },
    );
  }
}

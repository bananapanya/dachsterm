import { tr } from '../../lib/i18n';
import { validId } from './programIds';

/**
 * The subagents a terminal tab's CLI agent runs (AC.8), as its hooks report them with
 * `OSC 777;DachsTerm;agent;start|stop;<id>;<type>`. Only the type, the time and whether it still
 * runs are known; its steps show in a chat tab only.
 */
export type TerminalSubagent = {
  id: string;
  type: string;
  running: boolean;
  since: number;
  until: number | null;
};
export type SubagentSignal = { action: 'start' | 'stop'; id: string; type: string };

/** Kept per tab, finished ones going first. */
export const maxSubagents = 64;
const prefix = 'DachsTerm;agent;';

/** Whether an OSC 777 text is a subagent report, well formed or not. */
export const isSubagentReport = (value: string) => value.startsWith(prefix);

/** The report, or null when it is malformed. IDs and types follow the program status ID rule. */
export function subagentSignal(value: string): SubagentSignal | null {
  const match = /^DachsTerm;agent;(start|stop);([^;]*);([^;]*)$/.exec(value);
  if (!match) return null;
  const [, action, id, type] = match;
  if (!validId(id) || (type !== '' && !validId(type))) return null;
  return { action: action as SubagentSignal['action'], id, type };
}

export class TerminalSubagents {
  private list: readonly TerminalSubagent[] = [];
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.list;
  private set(list: readonly TerminalSubagent[]) {
    this.list = list;
    this.listeners.forEach((listener) => listener());
  }
  signal({ action, id, type }: SubagentSignal, now = Date.now()) {
    const at = this.list.findIndex((a) => a.id === id);
    if (action === 'start') {
      const list = this.list.filter((a) => a.id !== id);
      list.push({ id, type, running: true, since: now, until: null });
      while (list.length > maxSubagents) {
        const done = list.findIndex((a) => !a.running);
        list.splice(done < 0 ? 0 : done, 1);
      }
      this.set(list);
      return;
    }
    // A stop for one this tab never saw start, or saw stop already, says nothing.
    if (at < 0 || !this.list[at].running) return;
    const list = this.list.slice();
    list[at] = { ...list[at], type: list[at].type || type, running: false, until: now };
    this.set(list);
  }
  /** The agent program is gone, and its subagents with it. */
  clear() {
    if (this.list.length) this.set([]);
  }
}

export const runningSubagents = (list: readonly TerminalSubagent[]) =>
  list.filter((a) => a.running).length;

function durationText(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return tr('terminal.subagents.seconds', { seconds });
  return tr('terminal.subagents.minutesSeconds', {
    minutes: Math.floor(seconds / 60),
    seconds: seconds % 60,
  });
}

/** One line per subagent, newest first: its type, whether it runs, and for how long it did. */
export function subagentLines(list: readonly TerminalSubagent[], now: number) {
  return [...list].reverse().map((a) =>
    tr('terminal.subagents.line', {
      type: a.type || tr('terminal.subagents.agent'),
      state: a.running ? tr('terminal.subagents.running') : tr('terminal.subagents.finished'),
      time: durationText((a.until ?? now) - a.since),
    }),
  );
}

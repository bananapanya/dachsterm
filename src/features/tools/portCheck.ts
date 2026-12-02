import { tr, getLocale } from '../../lib/i18n';
/** A port check's results as they arrive. The backend decides what is tried and what it means. */
export type Outcome =
  | 'open'
  | 'closed'
  | 'noResponse'
  | 'unreachable'
  | 'unknown'
  | 'closedOrUnreachable'
  | 'closedOrNoResponse';
export type CheckMethod = 'direct' | 'bash' | 'nc';
export type CheckPhase = 'probing' | 'confirming' | 'fallback';
export type CheckEvent =
  | {
      type: 'result';
      host: string;
      port: number;
      outcome: Outcome;
      detail: string | null;
      method: CheckMethod;
    }
  | { type: 'progress'; done: number; total: number; waiting: boolean; phase: CheckPhase }
  | { type: 'notice'; message: string }
  | { type: 'finished'; cancelled: boolean; message: string | null };
export type CheckStart =
  | { state: 'needsConfirmation'; hosts: number; ports: number; attempts: number }
  | { state: 'running' };

export type CheckRow = Omit<Extract<CheckEvent, { type: 'result' }>, 'type'> & {
  /** When the result arrived, in milliseconds. */
  at: number;
};
export type CheckState = {
  running: boolean;
  rows: CheckRow[];
  done: number;
  total: number;
  waiting: boolean;
  phase: CheckPhase;
  notice: string | null;
  ended: string | null;
  cancelled: boolean;
  /** Checking one row again: the rest of the list stays and its counts do not apply. */
  keep: boolean;
};

export const idleCheck: CheckState = {
  running: false,
  rows: [],
  done: 0,
  total: 0,
  waiting: false,
  phase: 'probing',
  notice: null,
  ended: null,
  cancelled: false,
  keep: false,
};

export const beginCheck = (state: CheckState, keep: boolean): CheckState =>
  keep
    ? { ...state, running: true, keep: true, ended: null, cancelled: false, waiting: false }
    : { ...idleCheck, running: true };

const rowKey = (row: { host: string; port: number }) => `${row.host}\n${row.port}`;
const order = (a: CheckRow, b: CheckRow) =>
  a.host.localeCompare(b.host, undefined, { numeric: true }) || a.port - b.port;

export function applyCheckEvents(state: CheckState, events: CheckEvent[], now: number): CheckState {
  const rows = new Map(state.rows.map((row) => [rowKey(row), row]));
  let next = state;
  for (const event of events) {
    if (event.type === 'result') {
      const { host, port, outcome, detail, method } = event;
      rows.set(rowKey(event), { host, port, outcome, detail, method, at: now });
    } else if (event.type === 'progress') {
      if (!next.keep)
        next = {
          ...next,
          done: event.done,
          total: event.total,
          waiting: event.waiting,
          phase: event.phase,
        };
    } else if (event.type === 'notice') {
      next = { ...next, notice: event.message };
    } else {
      next = {
        ...next,
        running: false,
        waiting: false,
        cancelled: event.cancelled,
        ended: event.message,
        keep: false,
      };
    }
  }
  return { ...next, rows: [...rows.values()].sort(order) };
}

export const outcomeLabel: Record<Outcome, string> = {
  get open() {
    return tr('tree.chatOpen');
  },
  get closed() {
    return tr('tools.portCheck.closed');
  },
  get noResponse() {
    return tr('tools.portCheck.noResponse');
  },
  get unreachable() {
    return tr('tools.portCheck.notReachable');
  },
  get unknown() {
    return tr('tools.portCheck.unreachable');
  },
  get closedOrUnreachable() {
    return tr('tools.portCheck.closedOrUnreachable');
  },
  get closedOrNoResponse() {
    return tr('tools.portCheck.closedOrNoResponse');
  },
};

const outcomeNote: Record<Outcome, string> = {
  open: '',
  get closed() {
    return tr('tools.portCheck.reachedTargetNoProgramIs');
  },
  get noResponse() {
    return tr('tools.portCheck.highLikelihoodOfFirewallBlocking');
  },
  get unreachable() {
    return tr('tools.portCheck.deviceReportedPathDoesNot');
  },
  unknown: '',
  get closedOrUnreachable() {
    return tr('tools.portCheck.tooManyResultsUnableTo');
  },
  get closedOrNoResponse() {
    return tr('tools.portCheck.serverCommandsCannotDistinguishBetween');
  },
};

const methodNote: Record<CheckMethod, string> = {
  direct: '',
  get bash() {
    return tr('tools.portCheck.serverDisabledForwardingCheckedVia');
  },
  get nc() {
    return tr('tools.portCheck.serverDisabledForwardingCheckedViaServers');
  },
};

export const rowNote = (row: CheckRow) =>
  [row.detail ?? outcomeNote[row.outcome], methodNote[row.method]].filter(Boolean).join(' ');

export function checkSummary(state: CheckState): string {
  if (state.running && !state.keep) {
    const count = tr('tools.portCheck.progress', { done: state.done, total: state.total });
    if (state.waiting) return tr('tools.portCheck.waitingForServerResponse', { count });
    if (state.phase === 'confirming') return tr('tools.portCheck.checkingCloseReason', { count });
    if (state.phase === 'fallback')
      return tr('tools.portCheck.checkingViaServerCommand', { count });
    return count;
  }
  if (!state.rows.length && !state.cancelled) return '';
  const open = state.rows.filter((row) => row.outcome === 'open').length;
  return tr('tools.portCheck.outOfPortsAreOpen', { value1: state.rows.length, open });
}

/** Tab-separated, so it pastes into a spreadsheet: source, target, port, result, time. */
export const rowText = (row: CheckRow, source: string) =>
  [
    source,
    row.host,
    row.port,
    outcomeLabel[row.outcome],
    new Date(row.at).toLocaleString(getLocale()),
  ].join('\t');

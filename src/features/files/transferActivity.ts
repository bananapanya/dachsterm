import { tr } from '../../lib/i18n';
import type { Transfer } from './TransferQueue';

/** A queue with any of these is not done yet. A paused transfer waits for the user. */
const unfinished = new Set(['queued', 'scanning', 'running', 'paused']);

/** What the last reading of the queue held, to compare the next one with. */
export type TransferMemory = {
  statuses: ReadonlyMap<string, string>;
  /** Finished since the queue was last empty, reported together once it empties. */
  finished: readonly Transfer[];
};

export type TransferEvent =
  { kind: 'failed'; transfer: Transfer } | { kind: 'finished'; transfers: readonly Transfer[] };

/**
 * The activity a new reading of the transfer queue shows: each transfer that failed, and once
 * the queue empties, what finished in it. The first reading only sets the starting point, so
 * what happened before the app looked is not reported.
 */
export function transferEvents(memory: TransferMemory | null, list: readonly Transfer[]) {
  const statuses = new Map(list.map((t) => [t.id, t.status]));
  if (!memory) return { memory: { statuses, finished: [] }, events: [] };
  const events: TransferEvent[] = [];
  const finished = [...memory.finished];
  for (const transfer of list) {
    const before = memory.statuses.get(transfer.id);
    if (before === transfer.status) continue;
    if (transfer.status === 'failed') events.push({ kind: 'failed', transfer });
    if (transfer.status === 'completed') finished.push(transfer);
  }
  if (finished.length && !list.some((t) => unfinished.has(t.status))) {
    events.push({ kind: 'finished', transfers: finished });
    return { memory: { statuses, finished: [] }, events };
  }
  return { memory: { statuses, finished }, events };
}

/** One line for the transfers that finished together. */
export function finishedText(transfers: readonly Transfer[]) {
  const [first, ...rest] = transfers;
  return rest.length
    ? tr('sftp.transferActivity.andMore', { name: first.name, count: rest.length })
    : first.name;
}

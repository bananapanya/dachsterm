import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { ExternalEdit } from '../../lib/externalEdit';
import { call, desktop } from '../../lib/ipc';
import { Poller } from '../../lib/poller';
import type { Transfer } from './TransferQueue';

export type FileClipboard = { sourceId: string; operation: 'copy' | 'move'; paths: string[] };
type Queues = { transfers: Transfer[]; edits: ExternalEdit[]; clipboard: FileClipboard | null };

const empty: Queues = { transfers: [], edits: [], clipboard: null };

// One reading a second for every open file panel, in any window, sent only after the last one
// came back.
const queues = new Poller<Queues>({
  read: async () => {
    const [transfers, edits, clipboard] = await Promise.all([
      call<Transfer[]>('transfer_list'),
      call<ExternalEdit[]>('edit_list'),
      call<FileClipboard | null>('file_clipboard', { action: 'get', value: null }),
    ]);
    return { transfers, edits, clipboard };
  },
  interval: 1000,
  initial: empty,
  // A closed app cannot update its view, so the last reading stays.
  failed: (last) => last,
  equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
});
const subscribe = (listener: () => void) =>
  desktop ? queues.subscribe(listener) : () => undefined;
const snapshot = () => queues.value;

/** The edits a session's file panel shows. One whose record is damaged could be any session's. */
export const editsOf = (edits: readonly ExternalEdit[], profileId: string) =>
  edits.filter((edit) => edit.profileId === profileId || edit.status === 'unreadable');

/**
 * Whether an upload over `connectionId` finished since the reading before, so the folder shown
 * may hold a new file. An upload that came and finished between two readings counts too.
 */
export function uploadLanded(
  before: ReadonlyMap<string, string> | null,
  list: readonly Transfer[],
  connectionId: string,
) {
  return (
    !!before &&
    list.some(
      (t) =>
        t.connectionId === connectionId &&
        t.direction === 'upload' &&
        t.status === 'completed' &&
        before.get(t.id) !== 'completed',
    )
  );
}

/** While more uploads are on their way, the folder is not listed again for each that finishes. */
export const relistMs = 5000;

/** How long to wait before listing the folder for an upload that finished, last listed at `last`. */
export function relistDelay(
  list: readonly Transfer[],
  connectionId: string,
  last: number,
  now: number,
) {
  const more = list.some(
    (t) =>
      t.connectionId === connectionId &&
      t.direction === 'upload' &&
      ['queued', 'scanning', 'running'].includes(t.status),
  );
  return more ? Math.max(0, last + relistMs - now) : 0;
}

/**
 * The transfer queue, external edits and file clipboard a file panel shows. `landed` runs when an
 * upload over the panel's connection finishes, so the listing shows the file without F5, in the
 * window the panel is in.
 */
export function useFileQueues(
  connectionId: string,
  landed: () => void,
  onClipboard: (clipboard: FileClipboard | null) => void,
) {
  const { transfers, edits, clipboard } = useSyncExternalStore(subscribe, snapshot);
  const statuses = useRef<ReadonlyMap<string, string> | null>(null);
  const callbacks = useRef({ landed, onClipboard });
  const relist = useRef<{ last: number; timer?: ReturnType<typeof setTimeout> }>({ last: 0 });
  useEffect(() => {
    callbacks.current = { landed, onClipboard };
  });
  useEffect(() => {
    // The first reading only sets the starting point.
    if (transfers === empty.transfers) return;
    const { current } = relist;
    const waiting = current.timer !== undefined;
    if (waiting || uploadLanded(statuses.current, transfers, connectionId)) {
      clearTimeout(current.timer);
      const list = () => {
        relist.current = { last: Date.now() };
        callbacks.current.landed();
      };
      const delay = relistDelay(transfers, connectionId, current.last, Date.now());
      if (delay) current.timer = setTimeout(list, delay);
      else list();
    }
    statuses.current = new Map(transfers.map((t) => [t.id, t.status]));
  }, [transfers, connectionId]);
  useEffect(() => () => clearTimeout(relist.current.timer), []);
  useEffect(() => {
    callbacks.current.onClipboard(clipboard);
  }, [clipboard]);
  return { transfers, edits };
}

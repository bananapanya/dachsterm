import type { RequestData } from '../request/model';
import type { ApiRequestLocation } from './model';
import { requestDisplayName } from '../request/draft';

import { historyDocument, type HistoryEntry } from './history';
type Replay = { document: RequestData; root: string; environment: string | null; bytes: number };
// SQLite history is redacted. Only the current window can replay the original unsaved
// document. Keep this cache bounded even when a request carries a large text body.
const live = new Map<string, Replay>();
const budget = 4 * 1024 * 1024;
let bytes = 0;
const keyOf = (root: string, id: number) => JSON.stringify([root, id]);

export function forgetReplay(root: string, id: number) {
  const key = keyOf(root, id);
  bytes -= live.get(key)?.bytes ?? 0;
  live.delete(key);
}

export function rememberReplay(
  root: string,
  path: string,
  id: number,
  document: RequestData,
  environment: string | null,
) {
  const scope = path ? root : '';
  const size = new TextEncoder().encode(JSON.stringify(document)).length;
  forgetReplay(scope, id);
  if (size > budget) return;
  for (const [key, entry] of live) {
    if (live.size < 500 && bytes + size <= budget) break;
    bytes -= entry.bytes;
    live.delete(key);
  }
  live.set(keyOf(scope, id), { document, root, environment, bytes: size });
  bytes += size;
}

export function historyLocation(record: HistoryEntry): ApiRequestLocation {
  const replay = live.get(keyOf(record.root, record.id));
  if (record.path && !replay) {
    return {
      root: record.root,
      path: record.path,
      method: record.method,
      name: (record.path.split('/').pop() ?? record.path).replace(/\.req\.json$/, ''),
    };
  }
  const document = replay?.document ?? historyDocument(record);
  return {
    root: replay?.root ?? record.root,
    path: record.path,
    initial: document,
    name: requestDisplayName(document),
    method: document.method,
    historyId: record.id,
    historySnapshot: !!replay,
    historyEnvironment: replay?.environment,
  };
}

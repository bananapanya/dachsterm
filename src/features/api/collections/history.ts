import { call, errorText } from '../../../lib/ipc';
import { requestDisplayName } from '../request/draft';
import type { RequestData } from '../request/model';

export type HistoryEntry = {
  id: number;
  root: string;
  path: string;
  origin?: string;
  method: string;
  url: string;
  status: number;
  elapsedMs: number;
  timestamp: number;
};

export function historyDocument(entry: HistoryEntry): RequestData {
  const url = entry.url === '••••' ? '' : entry.url;
  return {
    name: requestDisplayName({ name: '', method: entry.method, url }),
    method: entry.method,
    url,
    settings: { origin: entry.origin ?? 'local' },
  };
}

export async function readHistory(scopes: string[]) {
  const results = await Promise.allSettled(
    scopes.map(async (root) =>
      (await call<Omit<HistoryEntry, 'root'>[]>('api_history', { root })).map((entry) => ({
        ...entry,
        root,
      })),
    ),
  );
  const failure = results.find((r) => r.status === 'rejected');
  return {
    error: failure ? errorText(failure.reason) : '',
    entries: results
      .flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 500),
  };
}

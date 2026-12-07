import { call } from '../../../lib/ipc';
import { measureGroups, type ServerRun, type ServerSample } from './serverRun';

export type HttpMeasurementHistoryItem = {
  id: string;
  started: number;
  url: string;
  method: string;
  count: number;
  concurrency: number;
  compare: boolean;
  elapsedMs: number;
  phase: 'complete' | 'stopped' | 'deadline' | 'failed';
  completed: number;
  errors: number;
  p95: number | null;
};

type ArchivedRun = {
  summary: HttpMeasurementHistoryItem;
  samples: (ServerSample & { completedMs: number })[];
};

export function historyRps(item: HttpMeasurementHistoryItem) {
  return item.completed >= 2 && item.elapsedMs > 0
    ? (item.completed * 1000) / item.elapsedMs
    : null;
}

export async function readMeasurementRun(id: string): Promise<ServerRun> {
  const { summary, samples } = await call<ArchivedRun>('api_measure_history_run', { id });
  return {
    ...summary,
    archived: true,
    groups: measureGroups(summary.count, summary.concurrency, summary.compare),
    samples,
  };
}

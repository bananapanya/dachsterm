import type { HttpMeasurementHistoryItem } from '../../../src/features/api/load/measurementHistory';
import type { ServerSample } from '../../../src/features/api/load/serverRun';
export type SavedSamples = (ServerSample & { completedMs: number })[];
export function historyFixture(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const budget = 20 + i * 4,
      time = 20 * (i + 1);
    const samples: SavedSamples = Array.from({ length: budget }, (_, j) => ({
      index: j + 1,
      completedMs: (j + 1) * 100,
      elapsedMs: time,
      status: j < i ? 500 : 200,
      error: null,
      group: 'fixed',
      groupElapsedMs: (j + 1) * 100,
      responseBytes: 10 * (j + 1),
    }));
    const summary: HttpMeasurementHistoryItem = {
      id: 'saved-' + i,
      started: Date.UTC(2026, 0, 2, 12 - i),
      method: i % 2 ? 'POST' : 'GET',
      url: 'https://service-' + (i + 1) + '.example.test',
      count: budget,
      completed: budget,
      errors: i,
      concurrency: 2,
      compare: false,
      p95: time,
      elapsedMs: budget * 100,
      phase: 'complete',
    };
    return { summary, samples };
  });
}

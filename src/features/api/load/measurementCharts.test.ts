import { expect, it } from 'vitest';
import { completionBins } from './MeasurementCharts';
import type { ServerRun } from './serverRun';

it('charts request completions and errors at their measured times, including silent intervals and a partial last bin', () => {
  const sample = (completedMs: number, status: number | null): ServerRun['samples'][number] => ({
    index: 1,
    completedMs,
    status,
    elapsedMs: 20,
    groupElapsedMs: completedMs,
    group: 'fixed',
    error: null,
  });
  const bins = completionBins([sample(100, 200), sample(100, 500), sample(250, null)], 250);
  expect(bins).toEqual([
    { start: 0, end: 100, count: 2, errors: 1, rate: 20 },
    { start: 100, end: 200, count: 0, errors: 0, rate: 0 },
    { start: 200, end: 250, count: 1, errors: 1, rate: 20 },
  ]);
});

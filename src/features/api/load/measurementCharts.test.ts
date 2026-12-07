import { expect, it } from 'vitest';
import { completionBins, latencyBins } from './measurementChartData';
import type { ServerRun } from './serverRun';

type Sample = ServerRun['samples'][number];
const sample = (
  completedMs: number,
  status: number | null,
  fields: Partial<Sample> = {},
): Sample => ({
  index: 1,
  completedMs,
  status,
  elapsedMs: 20,
  groupElapsedMs: completedMs,
  group: 'fixed',
  error: null,
  ...fields,
});

it('uses the measured duration of partial intervals and distinguishes silence from a zero error rate', () => {
  const bins = completionBins([sample(100, 200), sample(100, 500), sample(250, null)], 250);
  expect(bins).toEqual([
    {
      start: 0,
      end: 100,
      count: 2,
      errors: 1,
      rate: 20,
      errorPercent: 50,
      bytes: 0,
      byteSamples: 0,
    },
    {
      start: 100,
      end: 200,
      count: 0,
      errors: 0,
      rate: 0,
      errorPercent: null,
      bytes: 0,
      byteSamples: 0,
    },
    {
      start: 200,
      end: 250,
      count: 1,
      errors: 1,
      rate: 20,
      errorPercent: 100,
      bytes: 0,
      byteSamples: 0,
    },
  ]);
  expect(completionBins([sample(70, 200)], 70, 150)).toMatchObject([
    { end: 70, rate: 1000 / 70, errorPercent: 0 },
  ]);
  expect(completionBins([], 0)).toEqual([]);
});

it('bins complete response times including HTTP error codes and omits partial or failed transfers', () => {
  const times = [
    sample(1, 200, { elapsedMs: 0 }),
    sample(2, 404, { elapsedMs: 50 }),
    sample(3, 200, { elapsedMs: 51 }),
    sample(4, 200, { elapsedMs: 105, error: 'Interrupted' }),
    sample(5, null, { elapsedMs: 55 }),
  ];
  expect(latencyBins(times).map((b) => b.count)).toEqual([1, 0, 0, 0, 1, 1]);
  expect(latencyBins(times.slice(-2))).toEqual([]);
});

it('uses recorded body bytes, including empty and partial responses, and works with archived samples', () => {
  const response = {
    body: 'clipped',
    bytes: 40000,
    contentType: 'text/plain',
    headers: [],
    headersTruncated: false,
    encoding: 'text' as const,
    truncated: true,
  };
  const bins = completionBins(
    [
      sample(50, 200, { response }),
      sample(100, 200, { responseBytes: 0 }),
      sample(150, 502, { responseBytes: 28, error: 'Interrupted' }),
      sample(200, null),
    ],
    200,
  );
  expect(bins.map((b) => [b.bytes, b.byteSamples])).toEqual([
    [40000, 2],
    [28, 1],
  ]);
});

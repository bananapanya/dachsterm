import { describe, expect, it } from 'vitest';
import {
  compareMedians,
  measureGroups,
  summarizeGroup,
  isServerError,
  responsePercentiles,
  type ServerSample,
} from './serverRun';

describe('server measurement summaries', () => {
  const http = (
    status: number | null,
    elapsedMs: number,
    error: string | null = null,
  ): ServerSample => ({
    index: 1,
    group: 'fixed',
    groupElapsedMs: elapsedMs,
    status,
    elapsedMs,
    error,
  });

  it('splits one odd/even budget, allows any bounded slot count, and reduces slots to remaining calls', () => {
    for (let slots = 1; slots <= 32; slots++) {
      const groups = measureGroups(5, slots, true);
      expect(groups.reduce((n, g) => n + g.count, 0)).toBe(5);
      expect(groups.at(-1)!.slots).toBe(Math.min(slots, 3));
    }
    expect(measureGroups(1, 7, true)).toEqual([{ group: 'fixed', count: 1, slots: 1 }]);
    expect(measureGroups(6, 3, true)).toEqual([
      { group: 'baseline', count: 3, slots: 1 },
      { group: 'concurrent', count: 3, slots: 3 },
    ]);
  });
  it('counts error codes and throughput across a whole group, including batch spacing', () => {
    const samples = [http(200, 10), { ...http(503, 20), groupElapsedMs: 1000 }];
    expect(summarizeGroup(samples)).toMatchObject({
      rps: 2,
      p50: 15,
      p95: 20,
      transfers: 2,
      errors: 1,
      statuses: [
        [200, 1],
        [503, 1],
      ],
    });
    expect(summarizeGroup(samples.slice(0, 1)).rps).toBeUndefined();
  });
  it('times complete HTTP error responses and excludes partial or missing responses', () => {
    const samples = [
      http(200, 10),
      http(200, 20),
      http(500, 90),
      http(200, 500, 'incomplete body'),
      http(null, 900, 'timeout'),
    ];
    expect(responsePercentiles(samples)).toEqual({ p50: 20, p95: 90 });
    expect(samples.filter(isServerError)).toHaveLength(3);
  });

  it('compares paired group medians regardless of the wait between request starts', () => {
    const a = summarizeGroup([http(200, 10), { ...http(200, 20), groupElapsedMs: 1500 }]);
    const b = summarizeGroup([
      { ...http(200, 21), peakInFlight: 2 },
      { ...http(500, 19), peakInFlight: 1 },
      http(null, 500, 'timeout'),
    ]);
    expect(compareMedians(a, b)).toEqual({ serialCount: 2, concurrentCount: 2, delta: 5 });
    expect(compareMedians(b, a)?.delta).toBe(-5);
    expect(compareMedians(a, a)?.delta).toBe(0);
    expect(compareMedians(a, summarizeGroup([http(200, 20)]))).toBeUndefined();
    expect(a.peakInFlight).toBe(0);
    expect(b.peakInFlight).toBe(2);
  });

  it('reports no percentile for an empty run or one with only transfer failures', () => {
    for (const samples of [[], [http(null, 700, 'timeout')]]) {
      expect(responsePercentiles(samples)).toEqual({ p50: undefined, p95: undefined });
    }
  });
});

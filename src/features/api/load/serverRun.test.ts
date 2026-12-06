import { describe, expect, it } from 'vitest';
import { isServerError, responsePercentiles, type ServerSample } from './serverRun';

describe('server measurement summaries', () => {
  const http = (
    status: number | null,
    elapsedMs: number,
    error: string | null = null,
  ): ServerSample => ({
    index: 1,
    status,
    elapsedMs,
    error,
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

  it('reports no percentile for an empty run or one with only transfer failures', () => {
    for (const samples of [[], [http(null, 700, 'timeout')]]) {
      expect(responsePercentiles(samples)).toEqual({ p50: undefined, p95: undefined });
    }
  });
});

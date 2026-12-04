import { describe, expect, it } from 'vitest';
import type { UsageView } from './types';
import { totalSeries } from './drawUsage';
import {
  addSample,
  familyOf,
  limitsOf,
  modelShares,
  runOutAt,
  usageAge,
  type UsageSample,
} from './usage';

const minute = 60_000;

describe('five-hour pace', () => {
  it('projects the run-out time from the kept readings', () => {
    let samples: UsageSample[] = [];
    samples = addSample(samples, { at: 0, percent: 50 });
    samples = addSample(samples, { at: 10 * minute, percent: 60 });
    // 10% per 10 minutes, 40% left: 40 minutes after the last reading.
    expect(runOutAt(samples, null)).toBe(50 * minute);
    expect(runOutAt(samples, 30 * minute)).toBeNull();
  });

  it('needs a real span and a rising use', () => {
    expect(
      runOutAt(
        [
          { at: 0, percent: 10 },
          { at: minute, percent: 20 },
        ],
        null,
      ),
    ).toBeNull();
    expect(
      runOutAt(
        [
          { at: 0, percent: 10 },
          { at: 5 * minute, percent: 10 },
        ],
        null,
      ),
    ).toBeNull();
  });

  it('reads the same status line once', () => {
    let samples: UsageSample[] = [];
    samples = addSample(samples, { at: minute, percent: 30 });
    samples = addSample(samples, { at: minute, percent: 30 });
    samples = addSample(samples, { at: 0, percent: 20 });
    expect(samples).toEqual([{ at: minute, percent: 30 }]);
  });

  it('forgets readings before a reset and older than the window', () => {
    let samples: UsageSample[] = [{ at: 0, percent: 80 }];
    samples = addSample(samples, { at: minute, percent: 2 });
    expect(samples).toEqual([{ at: minute, percent: 2 }]);
    samples = addSample(samples, { at: 40 * minute, percent: 5 });
    expect(samples).toEqual([{ at: 40 * minute, percent: 5 }]);
  });
});

describe('usage age', () => {
  const view = (asOf: number | null, used = true): UsageView => ({
    fiveHour: used ? { usedPercentage: 34, resetsAt: null } : null,
    sevenDay: null,
    rateLimitedUntil: null,
    source: null,
    asOf,
  });

  it('labels numbers from a status line written a while ago', () => {
    expect(usageAge(view(0), 12 * minute)).toMatch(/12m/);
    expect(usageAge(view(0), 30_000)).toBeNull();
    expect(usageAge(view(null), 12 * minute)).toBeNull();
    expect(usageAge(view(0, false), 12 * minute)).toBeNull();
  });
});

describe('usage zone values', () => {
  it('orders the limits most used first and keeps them within 0 to 1', () => {
    const usage: UsageView = {
      fiveHour: { usedPercentage: 30, resetsAt: 1 },
      sevenDay: { usedPercentage: 120, resetsAt: null },
      rateLimitedUntil: null,
      source: null,
      asOf: null,
    };
    expect(limitsOf(usage)).toEqual([
      { window: 'sevenDay', used: 1, resetsAt: null },
      { window: 'fiveHour', used: 0.3, resetsAt: 1 },
    ]);
    expect(limitsOf({ ...usage, sevenDay: null }).map((l) => l.window)).toEqual(['fiveHour']);
    expect(limitsOf(null)).toEqual([]);
  });

  it('sums output tokens per model family, the largest first', () => {
    const session = (model: string | null, output: number) => ({ model, tokens: { output } });
    expect(familyOf('claude-opus-4-1')).toBe('opus');
    expect(familyOf('claude-mythos-1')).toBe('fable');
    expect(familyOf('gpt-x')).toBeNull();
    expect(
      modelShares([
        session('claude-sonnet-4', 10),
        session('claude-opus-4-1', 30),
        session('claude-sonnet-4-5', 25),
        session(null, 99),
        session('claude-haiku-4', 0),
      ]),
    ).toEqual([
      { family: 'sonnet', output: 35 },
      { family: 'opus', output: 30 },
    ]);
  });

  it('adds the sessions series bucket by bucket', () => {
    expect(totalSeries([[1, 2, 3], [10, 0, 5], []])).toEqual([11, 2, 8]);
  });
});

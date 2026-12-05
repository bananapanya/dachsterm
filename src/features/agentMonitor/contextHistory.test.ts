import { describe, expect, it } from 'vitest';
import { HISTORY_MIN_SPAN, historyLevels, historySpan } from './contextHistory';

describe('context history', () => {
  it('reaches back to its first point, and at least ten minutes', () => {
    const now = 100 * 60_000;
    expect(historySpan([[now - 30 * 60_000, 5]], now)).toEqual({
      from: now - 30 * 60_000,
      to: now,
    });
    expect(historySpan([[now - 60_000, 5]], now)).toEqual({
      from: now - HISTORY_MIN_SPAN,
      to: now,
    });
    expect(historySpan([], now)).toEqual({ from: now - HISTORY_MIN_SPAN, to: now });
  });

  it('holds each value until the next point and is empty before the first', () => {
    // Columns end at 10, 20, 30, 40.
    const points: [number, number][] = [
      [12, 50],
      [25, 90],
      [28, 20],
      [40, 30],
    ];
    expect(historyLevels(points, 100, 0, 40, 4)).toEqual([null, 0.5, 0.2, 0.3]);
  });

  it('caps a value over the window and reads an unknown window as empty', () => {
    expect(historyLevels([[0, 300]], 200, 0, 10, 2)).toEqual([1, 1]);
    expect(historyLevels([[0, 300]], 0, 0, 10, 1)).toEqual([0]);
  });
});

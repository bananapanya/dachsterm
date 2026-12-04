import { describe, expect, it } from 'vitest';
import { fitColumns } from './drawBottom';
import { columnTotal } from './drawUsage';
import { cacheHit, cellLength, centerWithin, clipCells, formatCount, formatSpan } from './format';

describe('grid text', () => {
  it('counts Hangul as two cells and clips to whole cells', () => {
    expect(cellLength('ab세션')).toBe(6);
    expect(clipCells('세션모니터', 6)).toBe('세션…');
    expect(clipCells('short', 8)).toBe('short');
  });

  it('keeps a centered tag inside its own slot', () => {
    // Centered when it fits.
    expect(centerWithin(50, 20, 0, 100)).toBe(40);
    // A character that wandered toward its neighbor keeps its tag in its slot.
    expect(centerWithin(95, 20, 0, 100)).toBe(80);
    expect(centerWithin(2, 20, 0, 100)).toBe(0);
  });

  it('formats counts and spans', () => {
    expect(formatCount(950)).toBe('950');
    expect(formatCount(12_345)).toBe('12.3k');
    expect(formatCount(2_500_000)).toBe('2.50M');
    expect(formatSpan(42)).toBe('42s');
    expect(formatSpan(3 * 3600 + 5 * 60)).toBe('3h05');
    expect(formatSpan(2 * 86400 + 4 * 3600)).toBe('2d4h');
  });

  it('gives the cache hit rate only once input was seen', () => {
    expect(cacheHit({ input: 0, cacheRead: 0, cacheCreation: 0 })).toBeNull();
    expect(cacheHit({ input: 10, cacheRead: 80, cacheCreation: 10 })).toBe(0.8);
  });
});

describe('table columns', () => {
  it('drop the least needed first and keep the essentials', () => {
    const all = fitColumns(200).map((c) => c.key);
    expect(all).toContain('cache');
    const narrow = fitColumns(60).map((c) => c.key);
    expect(narrow).toEqual(expect.arrayContaining(['number', 'session', 'state', 'context']));
    expect(narrow).not.toContain('age');
  });
});

describe('token graph columns', () => {
  it('keep every bucket and end at the newest one', () => {
    const series = Array.from({ length: 180 }, (_, i) => (i === 179 ? 7 : 1));
    const columns = 100;
    const all = Array.from({ length: columns }, (_, i) => columnTotal(series, i, columns));
    expect(all.reduce((a, b) => a + b, 0)).toBe(179 + 7);
    expect(all[columns - 1]).toBeGreaterThanOrEqual(7);
    const wide = Array.from({ length: 360 }, (_, i) => columnTotal([1, 2, 3], i, 360));
    expect(wide[0]).toBe(1);
    expect(wide[359]).toBe(3);
  });
});

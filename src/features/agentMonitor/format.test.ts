import { describe, expect, it } from 'vitest';
import { fitColumns } from './drawBottom';
import {
  cacheHit,
  cellLength,
  centerWithin,
  clipCells,
  formatCount,
  formatSpan,
  modelLabel,
} from './format';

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

  it('names a model without its prefix, with the effort it answered with', () => {
    expect(modelLabel('claude-fable-5-2', 'medium')).toBe('fable-5-2 medium');
    expect(modelLabel('claude-opus-5-5', null)).toBe('opus-5-5');
    expect(modelLabel(null, 'high')).toBe('high');
    expect(modelLabel(null, null)).toBe('');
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
    // What the session's processes use stays when the table narrows.
    expect(fitColumns(70).map((c) => c.key)).toEqual(expect.arrayContaining(['cpu', 'memory']));
  });

  it('shorten the name, then give up the context, in a table narrower than the essentials', () => {
    const width = (columns: { width: number }[]) => columns.reduce((sum, c) => sum + c.width, 0);
    const slim = fitColumns(55);
    expect(slim.map((c) => c.key)).toEqual([
      'number',
      'session',
      'state',
      'context',
      'cpu',
      'memory',
    ]);
    expect(width(slim)).toBe(55);
    const narrow = fitColumns(40);
    expect(narrow.map((c) => c.key)).toEqual(['number', 'session', 'state', 'cpu', 'memory']);
    expect(width(narrow)).toBeLessThanOrEqual(40);
    expect(fitColumns(22).map((c) => c.key)).toEqual(['number', 'session', 'state']);
  });
});

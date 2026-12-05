import { describe, expect, it } from 'vitest';
import { bubbleAt, stirOf, surfaceAt } from './tank';

describe('the liquid tank', () => {
  it('has no surface when empty and waves about the level otherwise', () => {
    expect(surfaceAt(0, 40, 1, 3, 2, 0)).toBe(0);
    for (let i = 0; i < 30; i++) {
      const s = surfaceAt(0.5, 40, 0, i, i * 0.31, 1);
      expect(Math.abs(s - 20)).toBeLessThanOrEqual(1.5);
    }
  });

  it('waves higher the more it is stirred, and a draining tank waves higher', () => {
    const spread = (stir: number, swell = 1) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < 60; i++) {
        const s = surfaceAt(0.5, 40, stir, i, 1.7, 0, swell);
        lo = Math.min(lo, s);
        hi = Math.max(hi, s);
      }
      return hi - lo;
    };
    expect(spread(1)).toBeGreaterThan(spread(0) * 3);
    expect(spread(1, 1.8)).toBeGreaterThan(spread(1) * 1.5);
  });

  it('keeps the level within the tank when the spring overshoots', () => {
    expect(surfaceAt(1.02, 40, 0, 0, 0, -Math.PI / 2)).toBeLessThanOrEqual(41.5);
  });

  it('reads activity as a stir from 0 to 1', () => {
    expect(stirOf(0)).toBe(0);
    expect(stirOf(0.75)).toBeCloseTo(0.5);
    expect(stirOf(5)).toBe(1);
  });

  it('rises its bubbles from the bottom to under the surface, faster when stirred', () => {
    const rows: number[] = [];
    for (let t = 0; t < 20; t += 0.05) {
      const b = bubbleAt(2, 97, t, 0.6, 20);
      if (!b) continue;
      expect(b.row).toBeGreaterThanOrEqual(0);
      expect(b.row).toBeLessThanOrEqual(18.5);
      expect(b.u).toBeGreaterThanOrEqual(0);
      expect(b.u).toBeLessThan(1);
      rows.push(b.row);
    }
    expect(rows.length).toBeGreaterThan(20);
    const rise = (stir: number) => {
      for (let t = 0; t < 20; t += 0.01) {
        const a = bubbleAt(1, 5, t, stir, 30);
        const b = bubbleAt(1, 5, t + 0.01, stir, 30);
        if (a && b && b.row > a.row) return b.row - a.row;
      }
      return 0;
    };
    expect(rise(1)).toBeGreaterThan(rise(0) * 2);
  });

  it('sinks its bubbles while draining', () => {
    for (let t = 0; t < 10; t += 0.013) {
      const a = bubbleAt(0, 3, t, 1, 20, true);
      const b = bubbleAt(0, 3, t + 0.013, 1, 20, true);
      if (a && b && a.u === b.u) expect(b.row).toBeLessThan(a.row);
    }
  });
});

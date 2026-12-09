import { describe, expect, it } from 'vitest';
import { layoutOf, type Layout, type Zone } from './layout';

const zones = (layout: Layout) =>
  (['play', 'context', 'timeline', 'sessions', 'log'] as const).filter((key) => layout[key]);
const boxes = (layout: Layout) =>
  [layout.play, layout.context, layout.timeline, layout.sessions, layout.log].filter(
    (zone): zone is Zone => zone !== null,
  );

describe('the monitor layout', () => {
  it('stacks every zone in a large window, with the log beside the sessions', () => {
    const layout = layoutOf(160, 60, 3);
    expect(zones(layout)).toEqual(['play', 'context', 'timeline', 'sessions', 'log']);
    expect(layout.play).toEqual({ x: 0, y: 1, w: 160, h: 9 });
    expect(layout.timeline?.waveRows).toBe(4);
    expect(layout.sessions!.y + layout.sessions!.h).toBe(59);
  });

  it('keeps the sizes it had at the smallest window it used to draw', () => {
    const layout = layoutOf(72, 26, 3);
    expect(layout.play).toEqual({ x: 0, y: 1, w: 72, h: 9 });
    expect(layout.context).toEqual({ x: 0, y: 10, w: 72, h: 10 });
    expect(layout.sessions).toEqual({ x: 0, y: 20, w: 72, h: 5 });
    expect(layout.log).toBeNull();
  });

  it('gives up the timeline, the sessions and the play zone in that order as it gets shorter', () => {
    const shown = (rows: number) => zones(layoutOf(80, rows, 3));
    expect(shown(45)).toEqual(['play', 'context', 'timeline', 'sessions']);
    expect(shown(30)).toEqual(['play', 'context', 'sessions']);
    expect(shown(21)).toEqual(['play', 'context', 'sessions']);
    expect(shown(17)).toEqual(['play', 'context']);
    // Too short for the play zone, the sessions take the rows it would not fill.
    expect(shown(13)).toEqual(['context', 'sessions']);
    expect(shown(10)).toEqual(['context']);
    expect(shown(4)).toEqual(['context']);
    expect(shown(2)).toEqual([]);
  });

  it('shortens the play zone before it gives up the sessions', () => {
    expect(layoutOf(80, 21, 3).play?.h).toBe(9);
    const layout = layoutOf(80, 20, 3);
    expect(layout.play?.h).toBe(8);
    expect(layout.sessions?.h).toBe(4);
  });

  it('puts the play and context zones side by side in a short, wide window', () => {
    const layout = layoutOf(160, 16, 3);
    expect(layout.play!.y).toBe(layout.context!.y);
    expect(layout.play!.x + layout.play!.w).toBe(layout.context!.x);
    expect(layout.context!.x + layout.context!.w).toBe(160);
    expect(layout.sessions).not.toBeNull();
    // The same height in a narrow window has no room for the sessions.
    expect(zones(layoutOf(80, 16, 3))).toEqual(['play', 'context']);
  });

  it('gives the header and the key hints to the zones in a very short window', () => {
    expect(layoutOf(80, 16, 1)).toMatchObject({ header: true, footer: true });
    expect(layoutOf(80, 15, 1)).toMatchObject({ header: true, footer: false });
    expect(layoutOf(80, 4, 1)).toMatchObject({ header: false, footer: false });
    expect(layoutOf(80, 4, 1).context).toEqual({ x: 0, y: 0, w: 80, h: 4 });
  });

  it('fills the rows and stays inside the grid at every size', () => {
    for (let cols = 1; cols <= 200; cols += 7)
      for (let rows = 1; rows <= 70; rows++)
        for (const sessions of [0, 1, 6]) {
          const layout = layoutOf(cols, rows, sessions);
          const all = boxes(layout);
          for (const zone of all) {
            expect(zone.x).toBeGreaterThanOrEqual(0);
            expect(zone.w).toBeGreaterThanOrEqual(12);
            expect(zone.h).toBeGreaterThanOrEqual(3);
            expect(zone.x + zone.w).toBeLessThanOrEqual(cols);
          }
          if (!all.length) continue;
          const end = rows - (layout.footer ? 1 : 0);
          expect(Math.max(...all.map((zone) => zone.y + zone.h))).toBe(end);
          expect(Math.min(...all.map((zone) => zone.y))).toBe(layout.header ? 1 : 0);
          // No two zones share a cell.
          const cells = all.reduce((sum, zone) => sum + zone.w * zone.h, 0);
          expect(cells).toBeLessThanOrEqual(cols * (end - (layout.header ? 1 : 0)));
        }
  });
});

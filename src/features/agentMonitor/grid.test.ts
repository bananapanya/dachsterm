import { describe, expect, it } from 'vitest';
import { Grid } from './grid';

/** A context whose font draws `M` 8px wide, `⇧` 13px and Hangul 15px, and that logs the draws. */
function fakeContext() {
  const draws: { text: string; x: number; scale: number }[] = [];
  const rects: { x: number; y: number; w: number; h: number; color: string }[] = [];
  let scale = 1;
  let shift = 0;
  const widths: Record<string, number> = { M: 8, '⇧': 13 };
  const context = {
    canvas: { width: 0, height: 0 },
    font: '',
    fillStyle: '',
    setTransform: () => {},
    measureText: (text: string) => ({
      width: [...text].reduce((sum, ch) => sum + (widths[ch] ?? (/[가-힣]/.test(ch) ? 15 : 8)), 0),
    }),
    save: () => {},
    restore: () => {
      scale = 1;
      shift = 0;
    },
    translate: (x: number) => {
      shift = x;
    },
    scale: (x: number) => {
      scale = x;
    },
    fillText: (text: string, x: number) => draws.push({ text, x: shift + x, scale }),
    fillRect: (x: number, y: number, w: number, h: number) =>
      rects.push({ x, y, w, h, color: context.fillStyle }),
  };
  return { context: context as unknown as CanvasRenderingContext2D, draws, rects };
}

describe('the cell grid', () => {
  it('narrows a symbol drawn wider than a cell, so the next character keeps its cell', () => {
    const { context, draws } = fakeContext();
    const grid = new Grid(context, 'mono');
    grid.resize(800, 400, 1);
    expect(grid.text(0, 0, '⇧F', '#000')).toBe(2);
    expect(draws[0]).toEqual({ text: '⇧', x: 0, scale: 8 / 13 });
    expect(draws[1]).toEqual({ text: 'F', x: 8, scale: 1 });
  });

  it('stretches a run of wide characters to two cells each', () => {
    const { context, draws } = fakeContext();
    const grid = new Grid(context, 'mono');
    grid.resize(800, 400, 1);
    expect(grid.text(1, 0, '세션a', '#000')).toBe(6);
    expect(draws[0]).toEqual({ text: '세션', x: 8, scale: 32 / 30 });
    expect(draws[1]).toEqual({ text: 'a', x: 40, scale: 1 });
  });

  it('draws pixel art as runs whose edges meet on device pixels', () => {
    const { context, rects } = fakeContext();
    const grid = new Grid(context, 'mono');
    // 8px cells at 1.25 device pixels per CSS pixel: a half cell is 4px, 5 device pixels.
    grid.resize(800, 400, 1.25);
    grid.pixels(['##o#', '.##.'], 0.3, 0.3, { '#': 'body', o: 'eye' });
    expect(rects.map((r) => r.color)).toEqual(['body', 'eye', 'body', 'body']);
    const [a, eye, b] = rects;
    expect(a.x + a.w).toBe(eye.x);
    expect(eye.x + eye.w).toBe(b.x);
    for (const r of rects) for (const v of [r.x, r.y, r.w, r.h]) expect((v * 1.25) % 1).toBe(0);
    expect(rects[3].y).toBe(a.y + a.h);
  });
});

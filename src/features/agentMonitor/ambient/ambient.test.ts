import { describe, expect, it } from 'vitest';
import { turned } from './blocks';
import { seeded } from './canvas';
import { AMBIENT_NAMES, createAmbient, nextAmbient } from './index';
import { dominoLayout } from './dominoes';
import { fishDepth } from './aquarium';
import { blobField } from './lava';
import { generation } from './life';
import { ringRadius } from './pond';
import { settle } from './sand';

const field = (rows: string[]) => {
  const cols = rows[0].length;
  const cells = new Uint8Array(cols * rows.length);
  rows.forEach((line, r) =>
    [...line].forEach((ch, c) => (cells[r * cols + c] = ch === '#' ? 1 : 0)),
  );
  return { cells, cols, rows: rows.length };
};
const show = (cells: Uint8Array, cols: number) =>
  Array.from({ length: cells.length / cols }, (_, r) =>
    [...cells.subarray(r * cols, (r + 1) * cols)].map((v) => (v ? '#' : '.')).join(''),
  );

describe('ambient scenes', () => {
  it('turn a block shape a quarter at a time, back to where it started', () => {
    const shape: [number, number][] = [
      [0, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ];
    expect(turned(shape, 1)).toEqual([
      [1, 0],
      [0, 0],
      [0, 1],
      [0, 2],
    ]);
    expect(turned(shape, 4)).toEqual(shape);
  });

  it('let sand fall and slide down a side, losing no grain', () => {
    const { cells, cols, rows } = field(['.#.', '...', '.#.']);
    const moved = new Uint8Array(cells.length);
    settle(cells, cols, rows, () => 0.1, moved);
    expect(show(cells, cols)).toEqual(['...', '.#.', '.#.']);
    settle(cells, cols, rows, () => 0.1, moved);
    expect(show(cells, cols)).toEqual(['...', '...', '##.']);
    expect(cells.reduce((a, v) => a + v, 0)).toBe(2);
  });

  it('play the game of life on a field that wraps', () => {
    const blinker = field(['.....', '..#..', '..#..', '..#..', '.....']);
    const once = generation(blinker.cells, blinker.cols, blinker.rows);
    expect(show(once, 5)).toEqual(['.....', '.....', '.###.', '.....', '.....']);
    expect(show(generation(once, 5, 5), 5)).toEqual(show(blinker.cells, 5));
    const edge = field(['#...', '#...', '#...', '....']);
    expect(show(generation(edge.cells, 4, 4), 4)).toEqual(['....', '##.#', '....', '....']);
  });

  it('spread the rings of a drop one after another at a steady pace', () => {
    expect(ringRadius(0, 1)).toBe(-1);
    expect(ringRadius(1, 0)).toBeGreaterThan(ringRadius(1, 1));
    expect(ringRadius(2, 0) - ringRadius(1, 0)).toBeCloseTo(ringRadius(3, 0) - ringRadius(2, 0));
  });

  it('join two blobs only when they come close', () => {
    const apart = [
      { x: 0, y: 0, r: 3 },
      { x: 20, y: 0, r: 3 },
    ];
    const close = [
      { x: 0, y: 0, r: 3 },
      { x: 6, y: 0, r: 3 },
    ];
    expect(blobField(apart, 10, 0)).toBeLessThan(1);
    expect(blobField(close, 3, 0)).toBeGreaterThanOrEqual(1);
  });

  it('shape a fish thickest in the middle and thin at both ends', () => {
    expect(fishDepth(0, 8)).toBe(0);
    expect(fishDepth(8, 8)).toBe(0);
    expect(fishDepth(4, 8)).toBeGreaterThan(fishDepth(1, 8));
  });

  it('lay dominoes back and forth in lanes, each lane falling its own way', () => {
    const layout = dominoLayout(60, 24);
    expect(layout.lanes).toBe(2);
    const perLane = layout.slots / layout.lanes;
    const first = layout.at(0);
    const turn = layout.at(perLane);
    expect([first.dir, turn.dir]).toEqual([1, -1]);
    expect(turn.base).toBeGreaterThan(first.base);
    expect(layout.at(1).x - first.x).toBe(layout.spacing);
    for (let k = 0; k < layout.slots; k++) expect(layout.at(k).x).toBeLessThan(60);
  });

  it('hand over to a scene other than the one playing', () => {
    for (const name of AMBIENT_NAMES)
      for (const pick of [0, 0.5, 0.999]) expect(nextAmbient(name, pick)).not.toBe(name);
    expect(AMBIENT_NAMES).toContain(nextAmbient(null, 0.999));
  });

  it('take pulses and steps before they know their size', () => {
    for (const name of AMBIENT_NAMES) {
      const scene = createAmbient(name, 7);
      for (const pulse of [
        { kind: 'tool', tool: 'edit' },
        { kind: 'error' },
        { kind: 'prompt' },
        { kind: 'turnEnd' },
        { kind: 'compact' },
      ] as const)
        scene.feed(pulse);
      expect(() => scene.step(0.1, { working: true, outRate: 40 })).not.toThrow();
    }
  });

  it('draw the same chances from the same seed', () => {
    const a = seeded(42);
    const b = seeded(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

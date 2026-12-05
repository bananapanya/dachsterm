import { describe, expect, it } from 'vitest';
import { turned } from './blocks';
import { seeded } from './canvas';
import { AMBIENT_NAMES, createAmbient, nextAmbient } from './index';
import { generation } from './life';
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

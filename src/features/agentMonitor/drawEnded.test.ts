import { describe, expect, it } from 'vitest';
import { endedRows } from './drawEnded';
import type { Grid } from './grid';
import { pick } from './render';
import type { Scene } from './scene';

describe('ended session rows', () => {
  it('take at most half the room left, with a heading, and none without room', () => {
    expect(endedRows(3, 20)).toBe(4);
    expect(endedRows(30, 20)).toBe(10);
    expect(endedRows(3, 3)).toBe(0);
    expect(endedRows(0, 20)).toBe(0);
  });

  it('are picked after the running sessions, scrolled as drawn', () => {
    const grid = { cw: 10, ch: 20 } as Grid;
    const scene = { actors: [{}, {}] } as Scene;
    const geometry = {
      table: { x0: 0, x1: 500, y0: 100, first: 0, count: scene.actors.length },
      ended: { y0: 180, first: 3, rows: 2 },
    };
    expect(pick(geometry, scene, grid, 50, 125)).toBe(1);
    // A table scrolled past its first session.
    const scrolled = { table: { ...geometry.table, first: 1, count: 1 } };
    expect(pick(scrolled, scene, grid, 50, geometry.table.y0 + 5)).toBe(1);
    expect(pick(scrolled, scene, grid, 50, 125)).toBeNull();
    // The heading between the two lists is no session.
    expect(pick(geometry, scene, grid, 50, 165)).toBeNull();
    expect(pick(geometry, scene, grid, 50, 185)).toBe(2 + 3);
    expect(pick(geometry, scene, grid, 50, 205)).toBe(2 + 4);
    expect(pick(geometry, scene, grid, 50, 225)).toBeNull();
  });
});

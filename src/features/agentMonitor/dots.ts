import type { Rgb } from '../../themes/adapters/agentMonitor';
import type { Grid } from './grid';

/**
 * Round dots placed as braille sits in a terminal cell: two across and four down, the four closer
 * together than the gap to the next cell's, so a field of them shows bands. Dot (i, j) is column
 * `i` counted from the left of cell column `x` and row `j` counted down from the top of cell row
 * `y`. They go to the grid's open dot layer ([`Grid.withDots`]).
 */
export function dotGrid(grid: Grid, x: number, y: number) {
  const { cw, ch } = grid;
  const radius = Math.max(0.8, Math.min(cw * 0.16, ch * 0.075));
  const centerX = (i: number) => (x + Math.floor(i / 2)) * cw + cw * (i & 1 ? 0.72 : 0.28);
  const centerY = (j: number) => (y + Math.floor(j / 4)) * ch + ch * (0.23 + 0.19 * (j & 3));
  const dot = (i: number, j: number, color: Rgb, opacity = 1) =>
    grid.dot(centerX(i), centerY(j), radius, color, opacity);
  /** Takes dot (i, j) out, and a little around it. */
  const cut = (i: number, j: number) => grid.cutDot(centerX(i), centerY(j), radius + 0.6);
  return { dot, cut };
}

import type { Grid } from './grid';

const TAU = Math.PI * 2;

/**
 * Round dots placed as braille sits in a terminal cell: two across and four down, the four closer
 * together than the gap to the next cell's, so a field of them shows bands. Dot (i, j) is column
 * `i` counted from the left of cell column `x` and row `j` counted down from the top of cell row
 * `y`.
 */
export function dotGrid(grid: Grid, x: number, y: number) {
  const { g, cw, ch } = grid;
  const radius = Math.max(0.8, Math.min(cw * 0.16, ch * 0.075));
  const centerX = (i: number) => (x + Math.floor(i / 2)) * cw + cw * (i & 1 ? 0.72 : 0.28);
  const centerY = (j: number) => (y + Math.floor(j / 4)) * ch + ch * (0.23 + 0.19 * (j & 3));
  /** Adds dot (i, j) to the current path, to fill many of one color at once. */
  const path = (i: number, j: number, r = radius) => {
    const cx = centerX(i);
    const cy = centerY(j);
    g.moveTo(cx + r, cy);
    g.arc(cx, cy, r, 0, TAU);
  };
  const dot = (i: number, j: number, color: string, r = radius) => {
    g.fillStyle = color;
    g.beginPath();
    path(i, j, r);
    g.fill();
  };
  return { radius, path, dot };
}

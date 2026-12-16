import { gradient, toRgb, type Rgb } from '../../../themes/adapters/agentMonitor';
import { dotGrid } from '../dots';
import type { Grid } from '../grid';

/** The dots of the scene being drawn, as opacity, blue, green and red bytes; 0 is no dot. */
let cells = new Uint32Array(0);

/**
 * Dots to draw in one area, gathered and drawn at the end. Dot (i, j) counts from the area's top
 * left; dots outside are dropped, and a dot drawn twice takes the later color. One scene draws at
 * a time, so they share the room the dots are gathered in.
 */
export function dotCanvas(grid: Grid, x: number, y: number, w: number, h: number) {
  const cols = w * 2;
  const rows = h * 4;
  const dots = dotGrid(grid, x, y);
  const back = toRgb(grid.palette.background);
  const fg = grid.palette.foreground;
  if (cells.length < cols * rows) cells = new Uint32Array(cols * rows);
  else cells.fill(0);
  /** Dot (i, j) in `c` at opacity `a`: faint dots let the pane's background through. */
  const plot = (i: number, j: number, c: Rgb, a = 1) => {
    const ii = Math.round(i);
    const jj = Math.round(j);
    if (ii < 0 || jj < 0 || ii >= cols || jj >= rows || a <= 0.03) return;
    const opacity = Math.round(Math.min(1, a) * 255);
    cells[jj * cols + ii] =
      (opacity << 24) | ((c[2] & 255) << 16) | ((c[1] & 255) << 8) | (c[0] & 255);
  };
  const flush = () => {
    for (let at = 0; at < cols * rows; at++) {
      const v = cells[at];
      if (!v) continue;
      const color: Rgb = [v & 255, (v >>> 8) & 255, (v >>> 16) & 255];
      dots.dot(at % cols, Math.floor(at / cols), color, (v >>> 24) / 255);
    }
  };
  return { cols, rows, plot, flush, back, fg };
}

/** The session's color at `u` (0 to 1) along its stops, as the tank's liquid takes it. */
export const tone = (stops: readonly Rgb[], u: number) =>
  gradient(stops, 0.5 + 0.45 * Math.max(0, Math.min(1, u)));

/** A small repeatable random source, so a scene is the same for the same seed. */
export function seeded(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let r = Math.imul(s ^ (s >>> 15), 1 | s);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

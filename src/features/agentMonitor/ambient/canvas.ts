import { gradient, mix, paint, toRgb, type Rgb } from '../../../themes/adapters/agentMonitor';
import { dotGrid } from '../dots';
import type { Grid } from '../grid';

/**
 * Dots to draw in one area, gathered by color and drawn at the end, so a scene of thousands of
 * dots sets each color once. Dot (i, j) counts from the area's top left; dots outside are dropped,
 * and a dot drawn twice takes the later color.
 */
export function dotCanvas(grid: Grid, x: number, y: number, w: number, h: number) {
  const cols = w * 2;
  const rows = h * 4;
  const dots = dotGrid(grid, x, y);
  const back = toRgb(grid.palette.background);
  const fg = grid.palette.foreground;
  const colorAt = new Map<number, string>();
  /** Dot (i, j) in `c`, `a` of the way from the background: faint dots blend into it. */
  const plot = (i: number, j: number, c: Rgb, a = 1) => {
    const ii = Math.round(i);
    const jj = Math.round(j);
    if (ii < 0 || jj < 0 || ii >= cols || jj >= rows || a <= 0.03) return;
    // Sixteen steps of fade are enough, and keep the colors few.
    colorAt.set(jj * cols + ii, paint(mix(back, c, Math.round(Math.min(1, a) * 16) / 16), 1));
  };
  const flush = () => {
    const byColor = new Map<string, number[]>();
    for (const [at, color] of colorAt) {
      let list = byColor.get(color);
      if (!list) byColor.set(color, (list = []));
      list.push(at);
    }
    const g = grid.g;
    for (const [color, list] of byColor) {
      g.fillStyle = color;
      g.beginPath();
      for (const at of list) dots.path(at % cols, Math.floor(at / cols));
      g.fill();
    }
    colorAt.clear();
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

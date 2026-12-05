import { gradient, mix, paint, toRgb, type Rgb } from '../../themes/adapters/agentMonitor';
import { dotGrid } from './dots';
import type { Grid } from './grid';
import { GUIDES, WARN } from './tank';

/** The history reaches back at least this far, so a new session's first minutes are not stretched. */
export const HISTORY_MIN_SPAN = 10 * 60_000;

/** Where the history begins and ends: from its first point, or `HISTORY_MIN_SPAN` back, to now. */
export function historySpan(points: readonly (readonly [number, number])[], now: number) {
  const first = points.length ? Math.min(points[0][0], now) : now;
  return { from: Math.min(first, now - HISTORY_MIN_SPAN), to: now };
}

/**
 * The context's share of `window` at the end of each of `columns` equal spans from `from` to
 * `to`, or null before the first point. The context holds its value until the next point; the
 * caller ends `points` with the value the tank shows now.
 */
export function historyLevels(
  points: readonly (readonly [number, number])[],
  window: number,
  from: number,
  to: number,
  columns: number,
): (number | null)[] {
  const share = (used: number) => (window > 0 ? Math.min(1, used / window) : 0);
  const out: (number | null)[] = [];
  let k = -1;
  for (let i = 0; i < columns; i++) {
    const end = from + ((to - from) * (i + 1)) / columns;
    while (k + 1 < points.length && points[k + 1][0] <= end) k++;
    out.push(k < 0 ? null : share(points[k][1]));
  }
  return out;
}

/**
 * The context over time beside a tank, in the tank's dots and rows, so a level reads the same in
 * both: the tank's liquid as it was, dim, with its surface as a line. Guides at the scale's
 * shares and the warning share; drops are compactions or a cleared conversation.
 */
export function drawHistory(
  grid: Grid,
  levels: readonly (number | null)[],
  stops: readonly Rgb[],
  selected: boolean,
  x: number,
  y: number,
  h: number,
) {
  const { palette: p } = grid;
  const rows = Math.max(4, h * 4 - 1);
  const dots = dotGrid(grid, x, y);
  const at = (i: number, j: number) => dots.path(i, rows - 1 - j);
  const columns = levels.length;
  const fill = (color: string, each: (add: (i: number, j: number) => void) => void) => {
    grid.g.fillStyle = color;
    grid.g.beginPath();
    each(at);
    grid.g.fill();
  };
  fill(p.faint, (add) => {
    for (let i = 0; i < columns; i += 2) add(i, -1);
    for (const share of GUIDES) {
      const j = Math.round(rows * share);
      for (let i = 0; i < columns; i += 4) add(i, j);
    }
  });
  fill(paint(p.warningRgb, 0.45), (add) => {
    const j = Math.round(rows * WARN);
    for (let i = 0; i < columns; i += 2) add(i, j);
  });
  const back = toRgb(p.background);
  const tops = levels.map((l) => (l === null ? null : Math.max(0, Math.round(l * rows) - 1)));
  // The liquid that was: one dim color, warmer where it ran over the warning share.
  const body = mix(back, gradient(stops, 0.6), selected ? 0.4 : 0.28);
  const hot = mix(back, p.warningRgb, selected ? 0.45 : 0.32);
  const warnRow = Math.round(rows * WARN);
  fill(paint(body, 1), (add) =>
    tops.forEach((top, i) => {
      if (top !== null) for (let j = 0; j < Math.min(top, warnRow); j++) add(i, j);
    }),
  );
  fill(paint(hot, 1), (add) =>
    tops.forEach((top, i) => {
      if (top !== null) for (let j = warnRow; j < top; j++) add(i, j);
    }),
  );
  // The surface, with the rises and drops between columns drawn as steps.
  const line = paint(mix(gradient(stops, 0.95), toRgb(p.title), selected ? 0.35 : 0), 1);
  const warm = paint(p.warningRgb, 1);
  tops.forEach((top, i) => {
    if (top === null) return;
    const before = i > 0 ? tops[i - 1] : null;
    const lo = before === null ? top : Math.min(top, before);
    const hi = before === null ? top : Math.max(top, before);
    for (let j = lo; j <= hi; j++) dots.dot(i, rows - 1 - j, j >= warnRow ? warm : line);
  });
}

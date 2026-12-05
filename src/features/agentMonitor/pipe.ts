import { gradient, mix, paint, toRgb, type Rgb } from '../../themes/adapters/agentMonitor';
import { dotGrid } from './dots';
import type { Grid } from './grid';
import { hash } from './tank';

/** Context the shortest pipe stands for, and the context that fills one. */
const PIPE_FROM = 5_000;
const PIPE_TO = 1_000_000;

/**
 * How far a subagent's pipe reaches, 0 to 1, from the context it holds. The subagent's own
 * transcript tells its tokens but not its model's window, so the pipe grows on a log scale between
 * fixed ends instead of standing for a share of a window it does not know.
 */
export function pipeShare(tokens: number) {
  if (tokens <= 0) return 0;
  const share = Math.log(tokens / PIPE_FROM) / Math.log(PIPE_TO / PIPE_FROM);
  return Math.max(0.04, Math.min(1, share));
}

export type Pipe = {
  /** How far the liquid reaches, 0 to 1. */
  share: number;
  /** The subagent works: liquid flows in from the parent's tank and sparks fly at the head. */
  running: boolean;
  /** The subagent finished: drawn pale while it blinks out. */
  done: boolean;
  phase: number;
  seed: number;
  stops: readonly Rgb[];
};

/**
 * A subagent's horizontal pipe, one or two cell rows high, in the dots of the parent's tank:
 * glass walls above and below, liquid from the left as far as its context reaches, brightest at
 * the head. While it works, bubbles run along it away from the tank and sparks jump off the head.
 */
export function drawPipe(
  grid: Grid,
  o: Pipe,
  x: number,
  y: number,
  cells: number,
  height: 1 | 2,
  t: number,
) {
  const { g, palette: p } = grid;
  const fg = p.foreground;
  const cols = Math.max(4, cells * 2);
  const last = cols - 1;
  const rows = height * 4;
  const bottom = rows - 1;
  const dots = dotGrid(grid, x, y);
  const inner = Array.from({ length: rows - 2 }, (_, j) => j + 1);

  // The glass: every other dot on the top and bottom rows, and a closed far end.
  g.fillStyle = p.line;
  g.beginPath();
  for (let i = 0; i <= last; i += 2) {
    dots.path(i, 0);
    dots.path(i, bottom);
  }
  for (const j of inner) dots.path(last, j);
  g.fill();

  const reach = Math.round(Math.min(1, o.share) * (last - 1));
  if (reach <= 0) return;
  const back = toRgb(p.background);
  const shade = (i: number) => {
    const u = i / Math.max(1, reach);
    const c = mix(back, gradient(o.stops, 0.6 + 0.35 * u), 0.75 + 0.25 * u);
    return o.done ? mix(c, fg, 0.5) : c;
  };
  for (let i = 0; i < reach; i++) {
    g.fillStyle = paint(shade(i), 1);
    g.beginPath();
    for (const j of inner) dots.path(i, j);
    g.fill();
  }
  const frame = Math.floor(t * 20);
  const head = reach - 1;
  const flicker = o.running ? 0.45 + 0.35 * hash(head, frame >> 1, o.seed) : 0.55;
  for (const j of inner) dots.dot(head, j, paint(mix(shade(head), fg, flicker), 1));
  if (!o.running) return;

  // Bubbles: a dot missing from the liquid with a bright one ahead of it, running to the head.
  const count = Math.max(1, Math.min(2 * height + 1, Math.floor((reach * height) / 8)));
  for (let k = 0; k < count; k++) {
    const run = t * 9 + o.phase * 3 + (k * reach) / count;
    const i = Math.floor(run % reach);
    if (i + 1 >= head) continue;
    const j = 1 + (Math.floor(run / reach + k * 7) % inner.length);
    g.fillStyle = p.background;
    g.beginPath();
    dots.path(i, j, dots.radius + 0.6);
    g.fill();
    dots.dot(i + 1, j, paint(mix(fg, shade(i), 0.4), 1));
  }
  // Sparks off the head, warm near it and cooling as they fly.
  const step = Math.floor(frame / 2);
  for (let k = 0; k < 2 + height; k++) {
    const r = hash(k * 53, step, o.seed);
    if (r < 0.45) continue;
    const away = 1 + Math.floor(hash(k, step, o.seed + 1) * 3);
    if (head + away > last - 1) continue;
    const j = Math.floor(hash(k, step, o.seed + 2) * rows);
    dots.dot(head + away, j, paint(mix(p.warningRgb, fg, away / 3), 1 - away * 0.2));
  }
}

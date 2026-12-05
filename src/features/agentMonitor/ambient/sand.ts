import { mix, type Rgb } from '../../../themes/adapters/agentMonitor';
import type { Grid } from '../grid';
import type { Kind } from '../stream';
import { hash } from '../tank';
import { dotCanvas, tone } from './canvas';
import type { Ambient, Mood, Paints, Pulse } from './types';

const KINDS: (Kind | 'error')[] = ['read', 'edit', 'bash', 'web', 'agent', 'tool', 'error'];
/** Grain values: 1 to STRATA are the session's color along its stops, then each kind. */
const STRATA = 48;
const TICK = 1 / 40;

/** One step of falling sand: each grain drops, or slides down a side, from the bottom up. */
export function settle(
  cells: Uint8Array,
  cols: number,
  rows: number,
  random: () => number,
  moved: Uint8Array,
) {
  moved.fill(0);
  for (let r = rows - 2; r >= 0; r--) {
    const flip = random() < 0.5;
    for (let k = 0; k < cols; k++) {
      const c = flip ? k : cols - 1 - k;
      const i = r * cols + c;
      const v = cells[i];
      if (!v) continue;
      const below = i + cols;
      let to = -1;
      if (!cells[below]) to = below;
      else {
        const side = random() < 0.5 ? -1 : 1;
        for (const d of [side, -side]) {
          const cc = c + d;
          if (cc >= 0 && cc < cols && !cells[below + d] && !cells[i + d]) {
            to = below + d;
            break;
          }
        }
      }
      if (to < 0) continue;
      cells[to] = v;
      cells[i] = 0;
      moved[to] = 1;
    }
  }
}

/**
 * The sand scene: while the session writes, sand pours from a wandering spout as fast as it
 * outputs, in the session's colors turning slowly, so the pile shows bands of time. Tool calls
 * throw a handful in their kind's color, a failure throws red, a new request moves the spout,
 * a finished turn makes the surface glitter, and a compaction opens the floor.
 */
export class Sand implements Ambient {
  private cols = 0;
  private rows = 0;
  private cells = new Uint8Array(0);
  private moved = new Uint8Array(0);
  private clock = 0;
  private tick = 0;
  private owed = 0;
  private spout = 0.5;
  private drain = 0;
  private glitter = 0;
  private pouring = false;

  constructor(private readonly random: () => number) {}

  feed(pulse: Pulse) {
    const r = this.random;
    if (pulse.kind === 'tool') this.toss(1 + KINDS.indexOf(pulse.tool) + STRATA, 10, r());
    else if (pulse.kind === 'error') this.toss(STRATA + KINDS.length, 14, r());
    else if (pulse.kind === 'prompt') {
      this.spout = 0.15 + r() * 0.7;
      this.toss(this.strata(), 24, this.spout);
    } else if (pulse.kind === 'turnEnd') this.glitter = 2.5;
    else this.drain = 4;
  }

  private strata() {
    return 1 + (Math.floor(this.clock * 0.6) % STRATA);
  }

  /** `count` grains of value `v` from the top, scattered around `at` (0 to 1 across). */
  private toss(v: number, count: number, at: number) {
    if (!this.cols) return;
    for (let k = 0; k < count; k++) {
      const c = Math.round(at * (this.cols - 1) + (this.random() - 0.5) * 8);
      const r = Math.floor(this.random() * 3);
      const i = r * this.cols + Math.max(0, Math.min(this.cols - 1, c));
      if (!this.cells[i]) this.cells[i] = v;
    }
  }

  step(dt: number, mood: Mood) {
    if (!this.cols) return;
    this.clock += dt;
    this.glitter = Math.max(0, this.glitter - dt);
    this.drain = Math.max(0, this.drain - dt);
    // The spout wanders; it pours while the session works, faster as it writes faster.
    const wander = 0.5 + 0.38 * Math.sin(this.clock * 0.23) * Math.cos(this.clock * 0.07);
    this.spout += (wander - this.spout) * Math.min(1, dt * 0.5);
    this.pouring = mood.working;
    if (mood.working) this.owed += dt * Math.min(70, 4 + mood.outRate * 0.8);
    const c = Math.round(this.spout * (this.cols - 1));
    while (this.owed >= 1) {
      this.owed -= 1;
      const cc = c + Math.round((this.random() - 0.5) * 2);
      if (cc >= 0 && cc < this.cols && !this.cells[cc]) this.cells[cc] = this.strata();
    }
    this.tick += dt;
    while (this.tick >= TICK) {
      this.tick -= TICK;
      if (this.drain > 0) this.cells.fill(0, (this.rows - 1) * this.cols);
      settle(this.cells, this.cols, this.rows, this.random, this.moved);
    }
    // A pile up to the top quarter drains through the floor for a while.
    const top = Math.floor(this.rows * 0.25) * this.cols;
    if (
      !this.drain &&
      this.cells.subarray(top, top + this.cols).some((v, i) => v && !this.moved[top + i])
    )
      this.drain = 1.2;
  }

  private fit(cols: number, rows: number) {
    if (cols === this.cols && rows === this.rows) return;
    const old = this.cells;
    const [oc, or] = [this.cols, this.rows];
    this.cells = new Uint8Array(cols * rows);
    this.moved = new Uint8Array(cols * rows);
    for (let r = 0; r < Math.min(rows, or); r++)
      for (let c = 0; c < Math.min(cols, oc); c++)
        this.cells[(rows - 1 - r) * cols + c] = old[(or - 1 - r) * oc + c];
    [this.cols, this.rows] = [cols, rows];
  }

  draw(grid: Grid, x: number, y: number, w: number, h: number, paints: Paints, t: number) {
    const canvas = dotCanvas(grid, x, y, w, h);
    this.fit(canvas.cols, canvas.rows);
    const { plot, fg } = canvas;
    const colorOf = (v: number): Rgb =>
      v <= STRATA
        ? tone(paints.stops, (v - 1) / (STRATA - 1))
        : paints.kinds[KINDS[v - STRATA - 1]];
    const frame = Math.floor(t * 12);
    for (let i = 0; i < this.cells.length; i++) {
      const v = this.cells[i];
      if (!v) continue;
      const c = i % this.cols;
      const r = (i - c) / this.cols;
      let color = colorOf(v);
      const surface = r === 0 || !this.cells[i - this.cols];
      if (this.moved[i]) color = mix(color, fg, 0.25);
      else if (surface && this.glitter > 0 && hash(i, frame, 3) > 0.7) color = fg;
      plot(c, r, color, this.moved[i] ? 1 : 0.82);
    }
    // The spout: a short stream of light at the top while it pours.
    const sc = Math.round(this.spout * (this.cols - 1));
    if (this.pouring)
      for (let r = 0; r < 3; r++) plot(sc, r, mix(tone(paints.stops, 1), fg, 0.3), 0.9 - r * 0.25);
    canvas.flush();
  }
}

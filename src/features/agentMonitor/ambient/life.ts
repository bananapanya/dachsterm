import { mix } from '../../../themes/adapters/agentMonitor';
import type { Grid } from '../grid';
import type { Kind } from '../stream';
import { dotCanvas, tone } from './canvas';
import type { Ambient, Mood, Paints, Pulse } from './types';

/** Patterns as rows of `#`, the cells alive. Each kind of tool call plants its own. */
const PATTERNS: Record<Kind, string[]> = {
  // A glider: edits travel.
  edit: ['.#.', '..#', '###'],
  // A beacon: reads blink.
  read: ['##..', '##..', '..##', '..##'],
  // The R-pentomino: commands stir up chaos.
  bash: ['.##', '##.', '.#.'],
  // A lightweight spaceship: the web flies across.
  web: ['.#..#', '#....', '#...#', '####.'],
  // An acorn: agents grow for a long time.
  agent: ['.#.....', '...#...', '##..###'],
  tool: ['###'],
};
/** Generations a second while the session works, and while it rests. */
const FAST = 12;
const SLOW = 3;
/** Seconds a dead cell glows on. */
const AFTERGLOW = 1.2;

/** The next generation on a field that wraps around its edges. */
export function generation(alive: Uint8Array, cols: number, rows: number) {
  const next = new Uint8Array(alive.length);
  for (let r = 0; r < rows; r++) {
    const up = ((r + rows - 1) % rows) * cols;
    const mid = r * cols;
    const down = ((r + 1) % rows) * cols;
    for (let c = 0; c < cols; c++) {
      const left = (c + cols - 1) % cols;
      const right = (c + 1) % cols;
      const n =
        alive[up + left] +
        alive[up + c] +
        alive[up + right] +
        alive[mid + left] +
        alive[mid + right] +
        alive[down + left] +
        alive[down + c] +
        alive[down + right];
      next[mid + c] = n === 3 || (n === 2 && alive[mid + c]) ? 1 : 0;
    }
  }
  return next;
}

/**
 * The life scene: the game of life at dot size, each tool call planting its kind's pattern in its
 * color somewhere on the field. New cells are white, old ones deepen into the session's colors and
 * the dead glow on a moment. It runs fast while the session works and slow at rest; a failure
 * burns a hole, a new request scatters a soup of cells, a finished turn plants a fleet of
 * gliders, and a compaction sweeps the field clean.
 */
export class Life implements Ambient {
  private cols = 0;
  private rows = 0;
  private alive = new Uint8Array(0);
  private age = new Float32Array(0);
  private glow = new Float32Array(0);
  private hue: (Kind | 'error' | null)[] = [];
  private gen = 0;
  private sweep = -1;
  private burn: { c: number; r: number; t: number } | null = null;

  constructor(private readonly random: () => number) {}

  feed(pulse: Pulse) {
    if (!this.cols) return;
    if (pulse.kind === 'tool') this.plant(pulse.tool);
    else if (pulse.kind === 'error') this.hole();
    else if (pulse.kind === 'prompt') this.soup();
    else if (pulse.kind === 'turnEnd') for (let k = 0; k < 4; k++) this.plant('edit');
    else this.sweep = 0;
  }

  private set(c: number, r: number, hue: Kind | 'error' | null) {
    const i =
      (((r % this.rows) + this.rows) % this.rows) * this.cols +
      (((c % this.cols) + this.cols) % this.cols);
    this.alive[i] = 1;
    this.age[i] = 0;
    this.hue[i] = hue;
  }

  private plant(kind: Kind) {
    const r = this.random;
    const pattern = PATTERNS[kind];
    const flipX = r() < 0.5;
    const flipY = r() < 0.5;
    const c0 = Math.floor(r() * this.cols);
    const r0 = Math.floor(r() * this.rows);
    pattern.forEach((line, dr) =>
      [...line].forEach((ch, dc) => {
        if (ch !== '#') return;
        const cc = flipX ? line.length - 1 - dc : dc;
        const rr = flipY ? pattern.length - 1 - dr : dr;
        this.set(c0 + cc, r0 + rr, kind);
      }),
    );
  }

  private soup() {
    const r = this.random;
    const c0 = Math.floor(r() * this.cols);
    const r0 = Math.floor(r() * this.rows);
    for (let k = 0; k < 60; k++)
      this.set(c0 + Math.floor(r() * 12), r0 + Math.floor(r() * 8), null);
  }

  private hole() {
    const r = this.random;
    const c = Math.floor(r() * this.cols);
    const rr = Math.floor(r() * this.rows);
    this.burn = { c, r: rr, t: 0.6 };
    for (let dr = -4; dr <= 4; dr++)
      for (let dc = -6; dc <= 6; dc++) {
        if ((dc / 6) ** 2 + (dr / 4) ** 2 > 1) continue;
        const i =
          ((rr + dr + this.rows) % this.rows) * this.cols + ((c + dc + this.cols) % this.cols);
        if (this.alive[i]) {
          this.alive[i] = 0;
          this.glow[i] = AFTERGLOW;
          this.hue[i] = 'error';
        }
      }
  }

  step(dt: number, mood: Mood) {
    if (!this.cols) return;
    if (this.burn) this.burn.t -= dt;
    if (this.burn && this.burn.t <= 0) this.burn = null;
    for (let i = 0; i < this.glow.length; i++) {
      this.glow[i] = Math.max(0, this.glow[i] - dt);
      if (this.alive[i]) this.age[i] += dt;
    }
    if (this.sweep >= 0) {
      const from = Math.floor(this.sweep * this.cols);
      this.sweep += dt * 0.8;
      const to = Math.min(this.cols, Math.floor(this.sweep * this.cols));
      for (let r = 0; r < this.rows; r++)
        for (let c = from; c < to; c++) {
          const i = r * this.cols + c;
          if (this.alive[i]) this.glow[i] = AFTERGLOW;
          this.alive[i] = 0;
        }
      if (this.sweep >= 1) this.sweep = -1;
    }
    // An empty field seeds itself while the session works.
    if (mood.working && this.alive.every((v) => !v)) this.soup();
    this.gen += dt * (mood.working ? FAST : SLOW);
    while (this.gen >= 1) {
      this.gen -= 1;
      const next = generation(this.alive, this.cols, this.rows);
      for (let i = 0; i < next.length; i++) {
        if (this.alive[i] && !next[i]) this.glow[i] = AFTERGLOW;
        if (!this.alive[i] && next[i]) {
          this.age[i] = 0;
          // A newborn takes after a living neighbour's kind, so colonies keep their color.
          this.hue[i] = this.neighbourHue(i);
        }
      }
      this.alive = next;
    }
  }

  private neighbourHue(i: number) {
    const c = i % this.cols;
    const r = (i - c) / this.cols;
    for (const [dc, dr] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
      [-1, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
    ]) {
      const j = ((r + dr + this.rows) % this.rows) * this.cols + ((c + dc + this.cols) % this.cols);
      if (this.alive[j] && this.hue[j]) return this.hue[j];
    }
    return null;
  }

  private fit(cols: number, rows: number) {
    if (cols === this.cols && rows === this.rows) return;
    const [alive, hue, oc, or] = [this.alive, this.hue, this.cols, this.rows];
    this.alive = new Uint8Array(cols * rows);
    this.age = new Float32Array(cols * rows).fill(9);
    this.glow = new Float32Array(cols * rows);
    this.hue = Array(cols * rows).fill(null);
    for (let r = 0; r < Math.min(rows, or); r++)
      for (let c = 0; c < Math.min(cols, oc); c++) {
        this.alive[r * cols + c] = alive[r * oc + c];
        this.hue[r * cols + c] = hue[r * oc + c];
      }
    [this.cols, this.rows] = [cols, rows];
  }

  draw(grid: Grid, x: number, y: number, w: number, h: number, paints: Paints) {
    const canvas = dotCanvas(grid, x, y, w, h);
    this.fit(canvas.cols, canvas.rows);
    const { plot, fg } = canvas;
    for (let i = 0; i < this.alive.length; i++) {
      const c = i % this.cols;
      const r = (i - c) / this.cols;
      const hue = this.hue[i];
      const own = hue ? paints.kinds[hue] : tone(paints.stops, r / this.rows);
      if (this.alive[i]) {
        // White when born, settling into its color, and into the session's as it grows old.
        const age = this.age[i];
        const color =
          age < 0.3
            ? mix(fg, own, age / 0.3)
            : mix(own, tone(paints.stops, 1 - r / this.rows), Math.min(0.6, age / 20));
        plot(c, r, color, 1);
      } else if (this.glow[i] > 0) plot(c, r, own, (this.glow[i] / AFTERGLOW) * 0.45);
    }
    if (this.burn)
      for (let k = 0; k < 18; k++) {
        const a = (k / 18) * Math.PI * 2;
        const spread = 1 + (0.6 - this.burn.t) * 10;
        plot(
          this.burn.c + Math.cos(a) * 6 * spread,
          this.burn.r + Math.sin(a) * 4 * spread,
          paints.kinds.error,
          this.burn.t / 0.6,
        );
      }
    canvas.flush();
  }
}

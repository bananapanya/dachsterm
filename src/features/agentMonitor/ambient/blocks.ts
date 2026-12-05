import { toRgb, type Rgb } from '../../../themes/adapters/agentMonitor';
import type { Grid } from '../grid';
import type { Kind } from '../stream';
import { dotCanvas, tone } from './canvas';
import type { Ambient, Mood, Paints, Pulse } from './types';

/** Shapes of four blocks, as `[column, row]` offsets. */
const SHAPES: [number, number][][] = [
  [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
  ],
  [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ],
  [
    [1, 0],
    [0, 1],
    [1, 1],
    [2, 1],
  ],
  [
    [0, 0],
    [0, 1],
    [1, 1],
    [2, 1],
  ],
  [
    [2, 0],
    [0, 1],
    [1, 1],
    [2, 1],
  ],
  [
    [1, 0],
    [2, 0],
    [0, 1],
    [1, 1],
  ],
  [
    [0, 0],
    [1, 0],
    [1, 1],
    [2, 1],
  ],
];
const QUEUE_MAX = 6;
/** The well is about as wide as it is tall, in blocks, and stands in the middle of its area. */
const WELL_SPARE = 4;
const CLEAR_SECONDS = 0.35;

/** A cell keeps what made it, not a color, so the colors follow the theme. */
type Cell = Kind | 'garbage' | 'session' | null;
type Piece = { cells: [number, number][]; x: number; y: number; tx: number; color: Cell };
type Spark = { x: number; y: number; vx: number; vy: number; life: number; color: Cell };

/** A shape turned `turns` quarter turns, moved to start at row and column 0. */
export function turned(shape: readonly [number, number][], turns: number): [number, number][] {
  let cells = shape.map(([c, r]) => [c, r] as [number, number]);
  for (let k = 0; k < turns % 4; k++) cells = cells.map(([c, r]) => [-r, c]);
  const c0 = Math.min(...cells.map(([c]) => c));
  const r0 = Math.min(...cells.map(([, r]) => r));
  return cells.map(([c, r]) => [c - c0, r - r0]);
}

/**
 * The falling-blocks scene: every tool call drops a block in its kind's color, placed where it
 * fits best; full rows flash and burst. A failed call pushes a grey row up from the bottom, a
 * finished turn sends a shimmer across the stack, and a compaction crumbles the whole stack.
 */
export class Blocks implements Ambient {
  private w = 0;
  private h = 0;
  private board: Cell[] = [];
  private piece: Piece | null = null;
  private queue: Cell[] = [];
  private sparks: Spark[] = [];
  private clearing: number[] = [];
  private clearFor = 0;
  private fall = 0;
  private slide = 0;
  private idle = 0;
  private shimmer = -1;
  private hurt = 0;

  constructor(private readonly random: () => number) {}

  feed(pulse: Pulse) {
    if (pulse.kind === 'tool') this.enqueue(pulse.tool);
    else if (pulse.kind === 'prompt') this.enqueue('session');
    else if (pulse.kind === 'error') this.garbage();
    else if (pulse.kind === 'turnEnd') this.shimmer = 0;
    else this.crumble();
  }

  private enqueue(cell: Cell) {
    if (this.queue.length < QUEUE_MAX) this.queue.push(cell);
  }

  private at(c: number, r: number) {
    return this.board[r * this.w + c];
  }

  private fits(cells: [number, number][], x: number, y: number) {
    return cells.every(([c, r]) => {
      const cc = x + c;
      const rr = y + r;
      return cc >= 0 && cc < this.w && rr < this.h && (rr < 0 || this.at(cc, rr) === null);
    });
  }

  private dropRow(cells: [number, number][], x: number) {
    let y = -4;
    if (!this.fits(cells, x, y)) return null;
    while (this.fits(cells, x, y + 1)) y++;
    return y;
  }

  /** The best turn and column for a shape: low, flat, few holes, rows filled; a little chance. */
  private place(shape: [number, number][]) {
    let best: { cells: [number, number][]; x: number; score: number } | null = null;
    for (let turns = 0; turns < 4; turns++) {
      const cells = turned(shape, turns);
      const width = Math.max(...cells.map(([c]) => c)) + 1;
      for (let x = 0; x + width <= this.w; x++) {
        const y = this.dropRow(cells, x);
        if (y === null) continue;
        const score = this.score(cells, x, y) + this.random() * 1.5;
        if (!best || score > best.score) best = { cells, x, score };
      }
    }
    return best;
  }

  private score(cells: [number, number][], x: number, y: number) {
    const filled = new Set(cells.map(([c, r]) => (y + r) * this.w + x + c));
    const solid = (c: number, r: number) =>
      r >= 0 && (filled.has(r * this.w + c) || this.at(c, r) !== null);
    let holes = 0;
    let rows = 0;
    for (const [c, r] of cells) {
      for (let rr = y + r + 1; rr < this.h && !filled.has(rr * this.w + x + c); rr++)
        if (!solid(x + c, rr)) holes++;
    }
    for (const r of new Set(cells.map(([, r]) => y + r))) {
      let full = true;
      for (let c = 0; c < this.w && full; c++) full = solid(c, r);
      if (full) rows++;
    }
    const top = Math.min(...cells.map(([, r]) => y + r));
    return top * 0.6 - holes * 3 + rows * 5;
  }

  private spawn() {
    const color = this.queue.shift();
    if (color === undefined) return;
    const shape = SHAPES[Math.floor(this.random() * SHAPES.length)];
    const spot = this.place(shape);
    if (!spot) {
      this.crumble();
      return;
    }
    const start = Math.floor(this.random() * Math.max(1, this.w - 3));
    this.piece = { cells: spot.cells, x: start, y: -4, tx: spot.x, color };
  }

  private garbage() {
    this.hurt = 0.5;
    if (!this.w) return;
    if (this.board.slice(0, this.w).some((c) => c !== null)) return this.crumble();
    const hole = Math.floor(this.random() * this.w);
    this.board.splice(0, this.w);
    for (let c = 0; c < this.w; c++) this.board.push(c === hole ? null : 'garbage');
  }

  private crumble() {
    for (let r = 0; r < this.h; r++)
      for (let c = 0; c < this.w; c++) {
        const color = this.at(c, r);
        if (color) this.burst(c, r, color, 1, 0.4);
      }
    this.board = this.board.map(() => null);
    this.piece = null;
    this.clearing = [];
  }

  private burst(c: number, r: number, color: Cell, count: number, up: number) {
    const r1 = this.random;
    for (let k = 0; k < count; k++)
      this.sparks.push({
        x: c * 2 + 1,
        y: r * 2 + 1,
        vx: (r1() - 0.5) * 18,
        vy: -up * 20 * r1() + (r1() - 0.5) * 6,
        life: 0.6 + r1() * 0.8,
        color,
      });
  }

  step(dt: number, mood: Mood) {
    if (!this.w) return;
    this.hurt = Math.max(0, this.hurt - dt);
    if (this.shimmer >= 0)
      this.shimmer = this.shimmer + dt * 1.6 > 1.2 ? -1 : this.shimmer + dt * 1.6;
    for (const s of this.sparks) {
      s.vy += 40 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.life -= dt;
    }
    this.sparks = this.sparks.filter((s) => s.life > 0 && s.y < this.h * 2 + 2);
    if (this.clearing.length) {
      this.clearFor -= dt;
      if (this.clearFor > 0) return;
      for (const r of this.clearing) {
        for (let c = 0; c < this.w; c++) this.burst(c, r, this.at(c, r), 2, 1);
        this.board.splice(r * this.w, this.w);
        this.board.unshift(...Array<Cell>(this.w).fill(null));
      }
      this.clearing = [];
    }
    // With nothing to drop, a block in the session's colors now and then keeps the stack alive,
    // more often while it works.
    this.idle += dt;
    if (!this.queue.length && !this.piece && this.idle > (mood.working ? 1.2 : 3))
      this.enqueue('session');
    if (!this.piece) {
      this.spawn();
      if (this.piece) this.idle = 0;
      return;
    }
    const piece = this.piece;
    this.slide += dt;
    while (this.slide > 0.05 && piece.x !== piece.tx) {
      this.slide -= 0.05;
      const nx = piece.x + Math.sign(piece.tx - piece.x);
      if (this.fits(piece.cells, nx, Math.floor(piece.y))) piece.x = nx;
      else break;
    }
    this.fall += dt * (mood.working ? 26 : 14);
    while (this.fall >= 1) {
      this.fall -= 1;
      if (this.fits(piece.cells, piece.x, piece.y + 1)) piece.y++;
      else return this.lock(piece);
    }
  }

  private lock(piece: Piece) {
    this.piece = null;
    for (const [c, r] of piece.cells) {
      const rr = piece.y + r;
      if (rr < 0) return this.crumble();
      this.board[rr * this.w + piece.x + c] = piece.color;
    }
    for (let r = 0; r < this.h; r++)
      if (this.board.slice(r * this.w, (r + 1) * this.w).every((c) => c !== null))
        this.clearing.push(r);
    this.clearFor = CLEAR_SECONDS;
  }

  /** A new size keeps the stack, standing on the floor from the left. */
  private fit(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    const old = this.board;
    const [ow, oh] = [this.w, this.h];
    this.board = Array<Cell>(w * h).fill(null);
    for (let r = 0; r < Math.min(h, oh); r++)
      for (let c = 0; c < Math.min(w, ow); c++)
        this.board[(h - 1 - r) * w + c] = old[(oh - 1 - r) * ow + c];
    [this.w, this.h] = [w, h];
    this.piece = null;
    this.clearing = [];
  }

  draw(grid: Grid, x: number, y: number, w: number, h: number, paints: Paints, t: number) {
    // A narrow well fills and clears rows; one as wide as the area would only ever lie flat.
    const bw = Math.min(w - 2, Math.max(6, h * 2 + WELL_SPARE));
    if (bw < 4) return;
    this.fit(bw, h * 2);
    const canvas = dotCanvas(grid, x, y, w, h);
    const ox = Math.floor((w - bw) / 2) * 2;
    const plot = (i: number, j: number, c: Rgb, a = 1) => canvas.plot(ox + i, j, c, a);
    const fg = canvas.fg;
    const wall = toRgb(grid.palette.line);
    for (let j = 0; j < canvas.rows; j += 2) {
      plot(-2, j, wall);
      plot(bw * 2 + 1, j, wall);
    }
    const colorOf = (cell: Cell, r: number): Rgb =>
      cell === 'garbage'
        ? fg
        : cell === 'session' || cell === null
          ? tone(paints.stops, 1 - r / this.h)
          : paints.kinds[cell];
    const block = (c: number, r: number, color: Rgb, a: number) => {
      for (const [dc, dr] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ])
        plot(c * 2 + dc, r * 2 + dr, color, a);
    };
    const flash = Math.floor(t * 14) % 2 === 0;
    for (let r = 0; r < this.h; r++) {
      const clearing = this.clearing.includes(r);
      for (let c = 0; c < this.w; c++) {
        const cell = this.at(c, r);
        if (cell === null) continue;
        let color = colorOf(cell, r);
        let a = cell === 'garbage' ? 0.35 : 0.8;
        if (clearing) [color, a] = [flash ? fg : color, 1];
        else if (this.shimmer >= 0) {
          const near = 1 - Math.min(1, Math.abs(c / this.w - this.shimmer) * 6);
          a = Math.min(1, a + near * 0.4);
        }
        if (this.hurt > 0 && cell === 'garbage') color = paints.kinds.error;
        block(c, r, color, a);
      }
    }
    const piece = this.piece;
    if (piece) {
      const color = colorOf(piece.color, 0);
      const ghost = this.dropRow(piece.cells, piece.x);
      if (ghost !== null && ghost > piece.y + 1)
        for (const [c, r] of piece.cells) block(piece.x + c, ghost + r, color, 0.18);
      for (const [c, r] of piece.cells) block(piece.x + c, piece.y + r, color, 1);
    }
    for (const s of this.sparks) plot(s.x, s.y, colorOf(s.color, 0), Math.min(1, s.life * 1.5));
    // What waits to drop, beside the well where there is room.
    this.queue.slice(0, Math.floor(canvas.rows / 3)).forEach((cell, k) => {
      for (const [di, dj] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ])
        plot(bw * 2 + 4 + di, 1 + k * 3 + dj, colorOf(cell, 0), 0.9 - k * 0.12);
    });
    canvas.flush();
  }
}

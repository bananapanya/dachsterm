import { mix, type Rgb } from '../../../themes/adapters/agentMonitor';
import type { Grid } from '../grid';
import type { Kind } from '../stream';
import { dotCanvas, tone } from './canvas';
import type { Ambient, Mood, Paints, Pulse } from './types';

type Hue = Kind | 'error' | { session: number };
type Tile = { hue: Hue; placedAt: number; fallAt: number | null };
/** Seconds a tile takes to fall, and between one tile falling and the next. */
const FALL = 0.22;
const NEXT = 0.07;
const PENDING_MAX = 6;

/** Where the dominoes stand: lanes run back and forth, each tile `spacing` dots from the last. */
export function dominoLayout(cols: number, rows: number) {
  const lanes = Math.max(1, Math.floor(rows / 10));
  const laneHeight = Math.floor(rows / lanes);
  const height = Math.max(3, laneHeight - 3);
  const spacing = Math.max(3, Math.round(height * 0.55));
  const perLane = Math.max(1, Math.floor((cols - 4) / spacing));
  const at = (k: number) => {
    const lane = Math.floor(k / perLane);
    const pos = k % perLane;
    const dir = lane % 2 === 0 ? 1 : -1;
    return {
      x: dir > 0 ? 2 + pos * spacing : cols - 3 - pos * spacing,
      base: lane * laneHeight + laneHeight - 1,
      dir,
    };
  };
  return { lanes, height, spacing, slots: lanes * perLane, at };
}

/**
 * The dominoes scene: tiles are set up one by one along lanes that run back and forth, in the
 * session's colors, faster while it works. Each tool call sets one in its kind's color, a new
 * request three. When the lanes are full or the turn ends the first tile is tipped and the chain
 * falls; a failure tips it early with a red tile, and a compaction sweeps the tiles away.
 */
export class Dominoes implements Ambient {
  private cols = 0;
  private rows = 0;
  private tiles: Tile[] = [];
  private pending: Hue[] = [];
  private clock = 0;
  private idle = 0;
  private clearAt = -1;

  constructor(private readonly random: () => number) {}

  feed(pulse: Pulse) {
    if (pulse.kind === 'tool') this.set(pulse.tool);
    else if (pulse.kind === 'prompt')
      for (let k = 0; k < 3; k++) this.set({ session: this.random() });
    else if (pulse.kind === 'error') {
      this.set('error');
      this.topple();
    } else if (pulse.kind === 'turnEnd') {
      if (this.tiles.length >= 6) this.topple();
    } else this.clearAt = this.clock;
  }

  private get falling() {
    return this.tiles.some((t) => t.fallAt !== null) || this.clearAt >= 0;
  }

  private set(hue: Hue) {
    if (!this.cols || this.falling) {
      if (this.pending.length < PENDING_MAX) this.pending.push(hue);
      return;
    }
    const { slots } = dominoLayout(this.cols, this.rows);
    if (this.tiles.length >= slots) return this.topple();
    this.tiles.push({ hue, placedAt: this.clock, fallAt: null });
    this.idle = 0;
    if (this.tiles.length >= slots) this.topple();
  }

  private topple() {
    if (this.falling || !this.tiles.length) return;
    // The chain starts a beat after the last tile lands.
    const start = this.clock + 0.4;
    this.tiles.forEach((t, k) => (t.fallAt = start + k * NEXT));
    this.clearAt = start + this.tiles.length * NEXT + FALL + 2;
  }

  step(dt: number, mood: Mood) {
    if (!this.cols) return;
    this.clock += dt;
    if (this.clearAt >= 0 && this.clock > this.clearAt + 0.8) {
      this.tiles = [];
      this.clearAt = -1;
      for (const hue of this.pending.splice(0)) this.set(hue);
    }
    this.idle += dt;
    if (this.idle > (mood.working ? 1.2 : 3)) {
      this.idle = 0;
      const { slots } = dominoLayout(this.cols, this.rows);
      this.set({ session: (this.tiles.length / Math.max(1, slots)) % 1 });
    }
  }

  draw(grid: Grid, x: number, y: number, w: number, h: number, paints: Paints) {
    const canvas = dotCanvas(grid, x, y, w, h);
    const { plot, fg, cols, rows } = canvas;
    [this.cols, this.rows] = [cols, rows];
    const layout = dominoLayout(cols, rows);
    const colorOf = (hue: Hue): Rgb =>
      typeof hue === 'object' ? tone(paints.stops, hue.session) : paints.kinds[hue];
    // Leaning on the next tile, a fallen one stands at this angle; the last lies flatter.
    const rest = Math.asin(Math.min(1, (layout.spacing - 1) / layout.height));
    const fade =
      this.clearAt >= 0 && this.clock > this.clearAt ? 1 - (this.clock - this.clearAt) / 0.8 : 1;
    this.tiles.forEach((tile, k) => {
      if (k >= layout.slots) return;
      const { x: tx, base, dir } = layout.at(k);
      const color = colorOf(tile.hue);
      const drop = Math.max(0, 1 - (this.clock - tile.placedAt) / 0.25) * 6;
      const u =
        tile.fallAt === null ? 0 : Math.max(0, Math.min(1, (this.clock - tile.fallAt) / FALL));
      const last = k === this.tiles.length - 1 || layout.at(k + 1).dir !== dir;
      const angle = u * u * (last ? 1.45 : rest);
      const hit = u >= 1 && this.clock - (tile.fallAt ?? 0) - FALL < 0.12;
      for (let s = 0; s < layout.height; s++) {
        const px = tx + dir * Math.sin(angle) * s;
        const py = base - drop - Math.cos(angle) * s;
        const shade = s === layout.height - 1 ? mix(color, fg, 0.35) : color;
        plot(px, py, hit ? fg : shade, fade);
        plot(px + 1, py, shade, 0.6 * fade);
      }
      // The pips: one bright dot in the middle of a standing tile.
      if (u === 0 && !drop) plot(tx, base - Math.floor(layout.height / 2), fg, 0.8 * fade);
    });
    canvas.flush();
  }
}

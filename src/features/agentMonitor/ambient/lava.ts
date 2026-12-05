import { mix, type Rgb } from '../../../themes/adapters/agentMonitor';
import type { Grid } from '../grid';
import type { Kind } from '../stream';
import { dotCanvas, tone } from './canvas';
import type { Ambient, Mood, Paints, Pulse } from './types';

/** A blob: where it is in parts of the area (0 to 1), its size in parts of the height. */
type Blob = {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  heat: number;
  hue: Kind | 'error' | { session: number };
};
const BLOBS_MAX = 10;
const BASE = 4;

/** How strongly the blobs at dot (i, j) are there: 1 or more is inside. */
export function blobField(blobs: { x: number; y: number; r: number }[], i: number, j: number) {
  let sum = 0;
  for (const b of blobs) {
    const d = (i - b.x) ** 2 + (j - b.y) ** 2;
    sum += (b.r * b.r) / (d + 0.01);
  }
  return sum;
}

/**
 * The lava lamp scene: warm blobs in the session's colors rise from the heater, cool at the top
 * and sink, joining and parting as they pass. Each tool call adds a blob of its kind's color at
 * the bottom; the heater burns hotter while the session works and flares on a new request. A
 * failure makes it boil red, a finished turn lets it cool, and a compaction sinks every blob.
 */
export class Lava implements Ambient {
  private blobs: Blob[] = [];
  private boil = 0;
  private flare = 0;
  private working = false;

  constructor(private readonly random: () => number) {
    for (let k = 0; k < BASE; k++)
      this.blobs.push(this.blob({ session: k / (BASE - 1) }, random()));
  }

  private blob(hue: Blob['hue'], y: number): Blob {
    const r = this.random;
    return { x: 0.1 + r() * 0.8, y, r: 0.1 + r() * 0.06, vx: 0, vy: 0, heat: r(), hue };
  }

  feed(pulse: Pulse) {
    if (pulse.kind === 'tool') {
      const b = this.blob(pulse.tool, 1.05);
      b.heat = 1;
      b.r *= 0.8;
      this.blobs.push(b);
      // The oldest blob of a kind gives way; the session's own stay.
      if (this.blobs.length > BLOBS_MAX) this.blobs.splice(BASE, 1);
    } else if (pulse.kind === 'error') this.boil = 1.5;
    else if (pulse.kind === 'prompt') {
      this.flare = 1;
      for (const b of this.blobs) b.heat = Math.min(1, b.heat + 0.4);
    } else if (pulse.kind === 'turnEnd') for (const b of this.blobs) b.heat *= 0.6;
    else for (const b of this.blobs) b.heat = 0;
  }

  step(dt: number, mood: Mood) {
    this.working = mood.working;
    this.boil = Math.max(0, this.boil - dt);
    this.flare = Math.max(0, this.flare - dt * 0.6);
    const heater = (mood.working ? 0.5 : 0.22) + this.flare * 0.6;
    const r = this.random;
    for (const b of this.blobs) {
      // Warmed at the bottom, cooled at the top; warm blobs rise.
      if (b.y > 0.8) b.heat = Math.min(1, b.heat + dt * heater);
      if (b.y < 0.25) b.heat = Math.max(0, b.heat - dt * 0.25);
      b.vy += (0.5 - b.heat) * dt * 0.3;
      b.vx += (r() - 0.5) * dt * 0.05;
      if (this.boil > 0) {
        b.vx += (r() - 0.5) * dt * 0.8 * this.boil;
        b.vy += (r() - 0.5) * dt * 0.8 * this.boil;
      }
      b.vx *= Math.exp(-dt * 1.5);
      b.vy *= Math.exp(-dt * 1.2);
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.x < 0.05 || b.x > 0.95) b.vx = -b.vx * 0.5;
      b.x = Math.max(0.05, Math.min(0.95, b.x));
      if (b.y > 1.05) [b.y, b.vy] = [1.05, Math.min(0, b.vy)];
      if (b.y < 0.05) [b.y, b.vy] = [0.05, Math.max(0, b.vy)];
    }
  }

  draw(grid: Grid, x: number, y: number, w: number, h: number, paints: Paints, t: number) {
    const canvas = dotCanvas(grid, x, y, w, h);
    const { plot, fg, cols, rows } = canvas;
    const colorOf = (hue: Blob['hue']): Rgb =>
      typeof hue === 'object' ? tone(paints.stops, hue.session) : paints.kinds[hue];
    // Blobs in dots: sizes follow the height, so a wide lamp holds more of them side by side.
    const placed = this.blobs.map((b) => ({ x: b.x * cols, y: b.y * rows, r: b.r * rows, b }));
    const heater = this.working ? 0.55 : 0.3;
    for (let i = 0; i < cols; i++)
      plot(
        i,
        rows - 1,
        tone(paints.stops, 1),
        heater + this.flare * 0.4 + Math.sin(i + t * 3) * 0.05,
      );
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const f = blobField(placed, i, j);
        if (f < 0.75) continue;
        let best = placed[0];
        let most = -1;
        for (const p of placed) {
          const near = (p.r * p.r) / ((i - p.x) ** 2 + (j - p.y) ** 2 + 0.01);
          if (near > most) [best, most] = [p, near];
        }
        let color = colorOf(best.b.hue);
        if (this.boil > 0) color = mix(color, paints.kinds.error, Math.min(1, this.boil) * 0.7);
        // A soft rim, a bright skin and a deep core, the hotter the brighter.
        if (f < 1) plot(i, j, color, (f - 0.75) * 1.2);
        else if (f < 1.25) plot(i, j, mix(color, fg, 0.35 * best.b.heat), 0.95);
        else plot(i, j, color, 0.8);
      }
    canvas.flush();
  }
}

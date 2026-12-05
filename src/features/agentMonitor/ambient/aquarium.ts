import { mix, type Rgb } from '../../../themes/adapters/agentMonitor';
import type { Grid } from '../grid';
import type { Kind } from '../stream';
import { hash } from '../tank';
import { dotCanvas, tone } from './canvas';
import type { Ambient, Mood, Paints, Pulse } from './types';

type Hue = Kind | 'error' | { session: number };
type Fish = {
  x: number;
  y: number;
  vx: number;
  wantY: number;
  length: number;
  hue: Hue;
  phase: number;
  leaving: boolean;
};
type Bubble = { x: number; y: number; vy: number; wobble: number };
type Flake = { x: number; y: number };
const FISH_MAX = 10;
const BASE = 3;
/** Seconds the water takes to drain and to fill again. */
const DRAIN = 1.5;
const FILL = 3.5;

/** The rows of dots a fish's body covers at `s` dots from its tail, for a body `length` long. */
export const fishDepth = (s: number, length: number) =>
  Math.round(Math.sin((Math.PI * Math.min(length, Math.max(0, s))) / length) * length * 0.22);

/**
 * The aquarium scene: fish in the session's colors swim among swaying weed and rising bubbles,
 * livelier while the session works. Each tool call brings in a fish of its kind's color while the
 * oldest swims away; a failure sends a big red fish through that scatters the rest, a new request
 * bubbles up from the floor, a finished turn drops food the fish race for, and a compaction
 * drains the tank and fills it again.
 */
export class Aquarium implements Ambient {
  private cols = 0;
  private rows = 0;
  private fish: Fish[] = [];
  private bubbles: Bubble[] = [];
  private flakes: Flake[] = [];
  private shark: Fish | null = null;
  private level = 1;
  private draining = -1;
  private bubbleOwed = 0;
  private working = false;

  constructor(private readonly random: () => number) {}

  private spawn(hue: Hue, edge: boolean): Fish {
    const r = this.random;
    const fromLeft = r() < 0.5;
    const length = 6 + Math.floor(r() * 4);
    return {
      x: edge ? (fromLeft ? -length : this.cols + length) : r() * this.cols,
      y: this.rows * (0.2 + r() * 0.6),
      vx: (fromLeft ? 1 : -1) * (5 + r() * 5),
      wantY: this.rows * (0.2 + r() * 0.6),
      length,
      hue,
      phase: r() * 10,
      leaving: false,
    };
  }

  feed(pulse: Pulse) {
    if (!this.cols) return;
    const r = this.random;
    if (pulse.kind === 'tool') {
      this.fish.push(this.spawn(pulse.tool, true));
      const staying = this.fish.filter((f) => !f.leaving);
      if (staying.length > FISH_MAX) staying[BASE].leaving = true;
    } else if (pulse.kind === 'error') {
      const shark = this.spawn('error', true);
      shark.length = 16;
      shark.vx *= 3;
      this.shark = shark;
    } else if (pulse.kind === 'prompt')
      for (let k = 0; k < 30; k++) this.bubble(this.cols * (0.3 + r() * 0.4));
    else if (pulse.kind === 'turnEnd') {
      const at = this.cols * (0.2 + r() * 0.6);
      for (let k = 0; k < 8; k++) this.flakes.push({ x: at + (r() - 0.5) * 12, y: -r() * 6 });
    } else this.draining = 0;
  }

  private bubble(x: number) {
    this.bubbles.push({
      x,
      y: this.rows - 1,
      vy: 6 + this.random() * 6,
      wobble: this.random() * 6,
    });
  }

  step(dt: number, mood: Mood) {
    if (!this.cols) return;
    this.working = mood.working;
    const r = this.random;
    while (this.fish.filter((f) => !f.leaving).length < BASE)
      this.fish.push(this.spawn({ session: this.fish.length / BASE }, false));
    if (this.draining >= 0) {
      this.draining += dt;
      const d = this.draining;
      this.level =
        d < DRAIN ? 1 - 0.65 * (d / DRAIN) : 0.35 + 0.65 * Math.min(1, (d - DRAIN) / FILL);
      if (d > DRAIN + FILL) this.draining = -1;
    }
    const surface = this.rows * (1 - this.level);
    const pace = mood.working ? 1.4 : 0.7;
    for (const f of this.fish) this.swim(f, dt, pace, surface);
    this.fish = this.fish.filter((f) => !f.leaving || (f.x > -20 && f.x < this.cols + 20));
    if (this.shark) {
      const s = this.shark;
      s.x += s.vx * dt;
      for (const f of this.fish)
        if (Math.abs(f.x - s.x) < 14) {
          f.vx = Math.sign(f.x - s.x || 1) * 14;
          f.wantY = r() < 0.5 ? surface + 2 : this.rows - 3;
        }
      if (s.x < -30 || s.x > this.cols + 30) this.shark = null;
    }
    this.bubbleOwed += dt * (mood.working ? 3 : 1);
    while (this.bubbleOwed >= 1) {
      this.bubbleOwed -= 1;
      this.bubble(r() < 0.6 ? this.cols * 0.85 : r() * this.cols);
    }
    for (const b of this.bubbles) {
      b.y -= b.vy * dt;
      b.wobble += dt * 4;
    }
    this.bubbles = this.bubbles.filter((b) => b.y > surface);
    for (const f of this.flakes) f.y = Math.min(this.rows - 2, f.y + dt * 3);
  }

  private swim(f: Fish, dt: number, pace: number, surface: number) {
    const r = this.random;
    f.phase += dt * 6 * pace;
    // Food draws every fish to the nearest flake; a fish that reaches it eats it.
    const food = this.flakes.reduce<Flake | null>(
      (best, k) => (!best || Math.abs(k.x - f.x) < Math.abs(best.x - f.x) ? k : best),
      null,
    );
    if (food && !f.leaving) {
      f.vx += Math.sign(food.x - f.x) * dt * 20;
      f.wantY = food.y;
      if (Math.abs(food.x - f.x) < 3 && Math.abs(food.y - f.y) < 3)
        this.flakes.splice(this.flakes.indexOf(food), 1);
    } else if (r() < dt * 0.3) f.wantY = surface + 3 + r() * (this.rows - surface - 6);
    const cruise = (5 + f.length * 0.4) * Math.sign(f.vx || 1);
    f.vx += (cruise - f.vx) * Math.min(1, dt * 0.8);
    f.x += f.vx * dt * pace;
    f.y += (f.wantY - f.y) * Math.min(1, dt * 0.8) + Math.sin(f.phase * 0.3) * dt;
    f.y = Math.max(surface + 2, Math.min(this.rows - 3, f.y));
    if (!f.leaving && (f.x < f.length || f.x > this.cols - f.length))
      f.vx = Math.abs(f.vx) * (f.x < f.length ? 1 : -1);
  }

  draw(grid: Grid, x: number, y: number, w: number, h: number, paints: Paints, t: number) {
    const canvas = dotCanvas(grid, x, y, w, h);
    const { plot, fg, cols, rows } = canvas;
    [this.cols, this.rows] = [cols, rows];
    const colorOf = (hue: Hue): Rgb =>
      typeof hue === 'object' ? tone(paints.stops, hue.session) : paints.kinds[hue];
    const surface = rows * (1 - this.level);
    for (let i = 0; i < cols; i++) {
      if (this.level < 1 || Math.sin(i * 0.5 + t * 2) > 0.3)
        plot(i, surface + Math.sin(i * 0.4 + t * 2.5) * 0.6, tone(paints.stops, 0.6), 0.45);
      if (hash(i, 5, 9) > 0.4) plot(i, rows - 1, tone(paints.stops, 0.1), 0.5);
    }
    const weed = paints.kinds.edit;
    for (let k = 0; k < cols / 14; k++) {
      const wx = hash(k, 3, 17) * cols;
      const tall = rows * (0.3 + hash(k, 4, 17) * 0.35);
      for (let j = 0; j < tall; j++) {
        const sway = Math.sin(t * (this.working ? 1.6 : 0.9) + j * 0.25 + k) * (j / tall) * 2.5;
        plot(wx + sway, rows - 2 - j, weed, 0.55);
      }
    }
    for (const f of this.flakes) plot(f.x, f.y, tone(paints.stops, 1), 0.9);
    for (const b of this.bubbles)
      plot(b.x + Math.sin(b.wobble) * 0.8, b.y, mix(fg, tone(paints.stops, 0.5), 0.3), 0.6);
    for (const f of this.fish) this.drawFish(plot, f, colorOf(f.hue), fg);
    if (this.shark) this.drawFish(plot, this.shark, colorOf(this.shark.hue), fg);
    canvas.flush();
  }

  private drawFish(
    plot: (i: number, j: number, c: Rgb, a?: number) => void,
    f: Fish,
    color: Rgb,
    fg: Rgb,
  ) {
    const d = Math.sign(f.vx) || 1;
    const L = f.length;
    const tail = f.x - (d * L) / 2;
    for (let s = 0; s <= L; s++) {
      const depth = fishDepth(s, L);
      const i = tail + d * s;
      for (let j = -depth; j <= depth; j++) {
        // The eye is a hole near the head.
        if (s === L - 2 && j === -Math.max(0, depth - 1) && depth > 0) continue;
        const belly = j > 0 ? 0.7 : 1;
        plot(i, f.y + j, j === -depth ? mix(color, fg, 0.3) : color, belly);
      }
    }
    // The tail flaps.
    const flap = Math.sin(f.phase) * 1.2;
    for (let k = 1; k <= 2; k++) {
      plot(tail - d * k, f.y - k + flap, color, 0.9);
      plot(tail - d * k, f.y + k + flap, color, 0.9);
    }
  }
}

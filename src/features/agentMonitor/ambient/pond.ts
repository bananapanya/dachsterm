import { mix, type Rgb } from '../../../themes/adapters/agentMonitor';
import type { Grid } from '../grid';
import type { Kind } from '../stream';
import { dotCanvas, tone } from './canvas';
import type { Ambient, Mood, Paints, Pulse } from './types';

type Hue = Kind | 'error' | 'session';
type Drop = { x: number; y: number; age: number; hue: Hue; size: number; rings: number };
type Splash = { x: number; y: number; vx: number; vy: number; life: number; hue: Hue };
type Lotus = { x: number; y: number; age: number };
/** Dots a second a ring spreads, seconds between rings of one drop, and how flat the rings lie. */
const SPEED = 9;
const GAP = 0.45;
const FLAT = 0.42;
const LOTUS_SECONDS = 7;

/** The radius of ring `k` of a drop `age` seconds old, or -1 before it starts. */
export const ringRadius = (age: number, k: number) =>
  age < k * GAP ? -1 : (age - k * GAP) * SPEED;

/**
 * The pond scene: rain falls on still water, rings spreading and crossing, a little faster while
 * the session works. Each tool call drops a stone of its kind's color; a failure throws a big red
 * one that splashes, a new request drops a large one in the middle, a finished turn opens a lotus,
 * and a compaction sends one ring across that leaves the water still.
 */
export class Pond implements Ambient {
  private cols = 0;
  private rows = 0;
  private drops: Drop[] = [];
  private splashes: Splash[] = [];
  private lotuses: Lotus[] = [];
  private rain = 0;
  private clock = 0;

  constructor(private readonly random: () => number) {}

  feed(pulse: Pulse) {
    if (!this.cols) return;
    const r = this.random;
    if (pulse.kind === 'tool') this.drop(pulse.tool, 1, 2);
    else if (pulse.kind === 'error') this.drop('error', 1.6, 3, true);
    else if (pulse.kind === 'prompt') this.drop('session', 1.8, 4, false, 0.5, 0.5);
    else if (pulse.kind === 'turnEnd')
      this.lotuses.push({
        x: this.cols * (0.15 + r() * 0.7),
        y: this.rows * (0.35 + r() * 0.4),
        age: 0,
      });
    else {
      this.drops = [];
      this.drop('session', 3, 1, false, 0.5, 0.5);
    }
    if (this.lotuses.length > 3) this.lotuses.shift();
  }

  private drop(hue: Hue, size: number, rings: number, splash = false, u?: number, v?: number) {
    const r = this.random;
    const x = this.cols * (u ?? 0.08 + r() * 0.84);
    const y = this.rows * (v ?? 0.15 + r() * 0.7);
    this.drops.push({ x, y, age: 0, hue, size, rings });
    if (this.drops.length > 24) this.drops.shift();
    if (splash)
      for (let k = 0; k < 16; k++)
        this.splashes.push({ x, y, vx: (r() - 0.5) * 16, vy: -6 - r() * 10, life: 0.8, hue });
  }

  step(dt: number, mood: Mood) {
    if (!this.cols) return;
    this.clock += dt;
    this.rain += dt * (mood.working ? 0.9 : 0.35);
    while (this.rain >= 1) {
      this.rain -= 1 + this.random();
      this.drop('session', 0.35, 1);
    }
    for (const d of this.drops) d.age += dt;
    const reach = Math.hypot(this.cols, this.rows / FLAT);
    this.drops = this.drops.filter((d) => ringRadius(d.age, d.rings - 1) < reach * d.size * 0.4);
    for (const s of this.splashes) {
      s.vy += 30 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.life -= dt;
    }
    this.splashes = this.splashes.filter((s) => s.life > 0);
    for (const l of this.lotuses) l.age += dt;
    this.lotuses = this.lotuses.filter((l) => l.age < LOTUS_SECONDS);
  }

  draw(grid: Grid, x: number, y: number, w: number, h: number, paints: Paints, t: number) {
    const canvas = dotCanvas(grid, x, y, w, h);
    const { plot, fg, cols, rows } = canvas;
    [this.cols, this.rows] = [cols, rows];
    const colorOf = (hue: Hue): Rgb =>
      hue === 'session' ? tone(paints.stops, 0.8) : paints.kinds[hue];
    // The water: faint glints drifting along the surface.
    for (let j = 1; j < rows; j += 3)
      for (let i = 0; i < cols; i++) {
        const glint = Math.sin(i * 0.31 + j * 1.7 + t * 0.8) * Math.sin(i * 0.07 - t * 0.3 + j);
        if (glint > 0.92) plot(i, j, tone(paints.stops, j / rows), (glint - 0.92) * 4);
      }
    for (const d of this.drops) {
      const color = colorOf(d.hue);
      // A falling drop's own fade: rings weaken as they spread.
      const fade = d.size * 1.3 * Math.exp(-d.age * 0.4);
      if (d.age < 0.15) plot(d.x, d.y, fg, 1);
      for (let k = 0; k < d.rings; k++) {
        const radius = ringRadius(d.age, k);
        if (radius < 0.5) continue;
        const a = Math.min(1, fade * (1 - k * 0.25));
        if (a < 0.05) continue;
        const steps = Math.max(8, Math.round(radius * 4));
        for (let s = 0; s < steps; s++) {
          const angle = (s / steps) * Math.PI * 2;
          // The near side of a ring catches the light.
          const lit = 0.75 + 0.25 * Math.sin(angle);
          const c = k === 0 && d.age < 0.6 ? mix(color, fg, 0.4) : color;
          plot(d.x + Math.cos(angle) * radius, d.y + Math.sin(angle) * radius * FLAT, c, a * lit);
        }
      }
    }
    for (const s of this.splashes) plot(s.x, s.y, mix(colorOf(s.hue), fg, 0.3), s.life * 1.25);
    for (const l of this.lotuses) this.drawLotus(plot, l, paints, fg);
    canvas.flush();
  }

  private drawLotus(
    plot: (i: number, j: number, c: Rgb, a?: number) => void,
    l: Lotus,
    paints: Paints,
    fg: Rgb,
  ) {
    const open = Math.min(1, l.age / 1.5);
    const fade = Math.min(1, (LOTUS_SECONDS - l.age) / 1.5);
    const leaf = paints.kinds.edit;
    for (let s = 0; s < 40; s++) {
      const angle = (s / 40) * Math.PI * 2;
      for (const rr of [5, 4])
        plot(l.x + Math.cos(angle) * rr, l.y + 1 + Math.sin(angle) * rr * FLAT, leaf, 0.5 * fade);
    }
    const petal = mix(tone(paints.stops, 0.2), fg, 0.35);
    for (let k = 0; k < 7; k++) {
      const angle = Math.PI + (k / 6) * Math.PI;
      const length = (2.5 + (k % 2) * 1.5) * open;
      for (let s = 0; s <= length * 2; s++)
        plot(l.x + Math.cos(angle) * s * 0.5, l.y + Math.sin(angle) * s * 0.6, petal, fade);
    }
    plot(l.x, l.y, fg, fade);
  }
}

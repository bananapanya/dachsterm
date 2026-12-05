import { mix, type Rgb } from '../../../themes/adapters/agentMonitor';
import type { Grid } from '../grid';
import type { Kind } from '../stream';
import { hash } from '../tank';
import { dotCanvas, tone } from './canvas';
import type { Ambient, Mood, Paints, Pulse } from './types';

type Flare = { at: number; hue: Kind | 'error'; life: number };
type Meteor = { x: number; y: number; vx: number; vy: number; life: number };
const BANDS = 3;
const FLARE_SECONDS = 4;

/**
 * The aurora scene: curtains of light in the session's colors wave across a starry sky, faster
 * while the session works. Each tool call spreads a glow of its kind's color through the
 * curtains; a failure makes them flicker red, a new request makes them surge, a finished turn
 * sends a meteor across, and a compaction draws the curtains away to return slowly.
 */
export class Aurora implements Ambient {
  private cols = 0;
  private rows = 0;
  private phase = 0;
  private flares: Flare[] = [];
  private meteors: Meteor[] = [];
  private hurt = 0;
  private surge = 0;
  private curtain = 1;
  private working = false;

  constructor(private readonly random: () => number) {
    this.phase = random() * 100;
  }

  feed(pulse: Pulse) {
    const r = this.random;
    if (pulse.kind === 'tool') this.flares.push({ at: r(), hue: pulse.tool, life: FLARE_SECONDS });
    else if (pulse.kind === 'error') {
      this.hurt = 1;
      this.flares.push({ at: r(), hue: 'error', life: FLARE_SECONDS / 2 });
    } else if (pulse.kind === 'prompt') this.surge = 1;
    else if (pulse.kind === 'turnEnd') {
      if (this.cols)
        this.meteors.push({
          x: this.cols * (0.2 + r() * 0.6),
          y: 0,
          vx: (r() < 0.5 ? -1 : 1) * this.cols * 0.9,
          vy: this.rows * 0.6,
          life: 1.2,
        });
    } else this.curtain = 0;
    if (this.flares.length > 8) this.flares.shift();
  }

  step(dt: number, mood: Mood) {
    this.working = mood.working;
    this.phase += dt * (mood.working ? 0.55 + Math.min(0.6, mood.outRate / 100) : 0.18);
    this.hurt = Math.max(0, this.hurt - dt);
    this.surge = Math.max(0, this.surge - dt * 0.5);
    this.curtain = Math.min(1, this.curtain + dt * 0.2);
    for (const f of this.flares) f.life -= dt;
    this.flares = this.flares.filter((f) => f.life > 0);
    for (const m of this.meteors) {
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.life -= dt;
    }
    this.meteors = this.meteors.filter((m) => m.life > 0);
  }

  draw(grid: Grid, x: number, y: number, w: number, h: number, paints: Paints, t: number) {
    const canvas = dotCanvas(grid, x, y, w, h);
    const { plot, fg, cols, rows } = canvas;
    [this.cols, this.rows] = [cols, rows];
    const frame = Math.floor(t * 4);
    for (let k = 0; k < (cols * rows) / 70; k++) {
      const twinkle = hash(k, frame, 13);
      if (twinkle > 0.5)
        plot(hash(k, 1, 3) * cols, hash(k, 2, 3) * rows, fg, (twinkle - 0.5) * 0.5);
    }
    const strength = this.curtain * (this.working ? 0.95 : 0.7) * (1 + this.surge * 0.5);
    const ph = this.phase;
    const sparkle = Math.floor(t * 6);
    for (let i = 0; i < cols; i++) {
      const u = i / cols;
      // Each kind's glow spreads from where it began, and fades.
      let tint: Rgb | null = null;
      let tintWeight = 0;
      for (const f of this.flares) {
        const spread = 0.08 + (1 - f.life / FLARE_SECONDS) * 0.5;
        const near = Math.max(0, 1 - Math.abs(u - f.at) / spread) * Math.min(1, f.life);
        if (near > tintWeight) [tint, tintWeight] = [paints.kinds[f.hue], near];
      }
      // Rays: brighter and dimmer columns that drift along the curtain.
      // Thin rays a dot wide, drifting along the curtain; between them the sky shows.
      const ray = Math.max(0, Math.sin(i * 1.7 + ph * 3 + Math.sin(i * 0.13 + ph) * 3)) ** 3;
      if (ray < 0.2) continue;
      for (let b = 0; b < BANDS; b++) {
        const wave = Math.sin(u * 6.3 * (1 + b * 0.4) + ph * (1 + b * 0.3) + b * 2);
        const top = rows * (0.12 + 0.14 * b) + wave * rows * 0.12;
        const length =
          rows * (0.3 + 0.2 * Math.sin(u * 11 + ph * 1.7 + b * 2)) * (1 + this.surge * 0.4);
        let color = tone(paints.stops, b / (BANDS - 1) + 0.15 * Math.sin(u * 3 + ph));
        if (tint) color = mix(color, tint, tintWeight * 0.85);
        if (this.hurt > 0 && Math.floor(t * 16 + b) % 2 === 0)
          color = mix(color, paints.kinds.error, this.hurt);
        for (let j = 0; j < length; j++) {
          const fade = (1 - j / length) ** 1.4;
          // Dots thin out down the ray and shimmer, as the light does.
          if (hash(i, j + b * 31, sparkle) > 0.3 + fade * 0.7) continue;
          const edge = j < 2 ? mix(color, fg, 0.45) : color;
          plot(i, top + j, edge, fade * (0.4 + ray * 0.6) * strength * (0.7 + tintWeight * 0.3));
        }
      }
    }
    for (const m of this.meteors)
      for (let k = 0; k < 14; k++)
        plot(
          m.x - m.vx * 0.012 * k,
          m.y - m.vy * 0.012 * k,
          fg,
          (1 - k / 14) * Math.min(1, m.life * 2),
        );
    canvas.flush();
  }
}

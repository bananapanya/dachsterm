import { mix, type Rgb } from '../../../themes/adapters/agentMonitor';
import type { Grid } from '../grid';
import type { Kind } from '../stream';
import { hash } from '../tank';
import { dotCanvas, tone } from './canvas';
import type { Ambient, Mood, Paints, Pulse } from './types';

/** What a shell or spark takes its color from. */
type Hue = Kind | 'error' | { session: number };
type Burst = 'peony' | 'ring' | 'crackle' | 'willow';
type Shell = {
  x: number;
  y: number;
  vy: number;
  top: number;
  hue: Hue;
  burst: Burst;
  size: number;
};
type Spark = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  hue: Hue;
  drag: number;
  flicker: boolean;
};
const SPARKS_MAX = 900;
const GRAVITY = 26;

/**
 * The fireworks scene: each tool call sends up a shell in its kind's color that bursts into a
 * peony; a new request fires a big ring in the session's colors, a failure a red crackle, a
 * finished turn a finale of three, and a compaction lets gold willows rain from the top. Between
 * them the sky twinkles, brighter while the session works.
 */
export class Fireworks implements Ambient {
  private cols = 0;
  private rows = 0;
  private shells: Shell[] = [];
  private sparks: Spark[] = [];
  private working = false;
  private idle = 0;

  constructor(private readonly random: () => number) {}

  feed(pulse: Pulse) {
    const r = this.random;
    if (pulse.kind === 'tool') this.launch(pulse.tool, 'peony', 1);
    else if (pulse.kind === 'error') this.launch('error', 'crackle', 1);
    else if (pulse.kind === 'prompt') this.launch({ session: r() }, 'ring', 1.6);
    else if (pulse.kind === 'turnEnd')
      for (let k = 0; k < 3; k++) this.launch({ session: k / 2 }, k === 1 ? 'ring' : 'peony', 1.2);
    else
      for (let k = 0; k < 5; k++)
        this.explode(
          this.random() * this.cols,
          this.random() * this.rows * 0.3,
          { session: 1 },
          'willow',
          1,
        );
  }

  private launch(hue: Hue, burst: Burst, size: number) {
    if (!this.cols) return;
    const r = this.random;
    this.shells.push({
      x: this.cols * (0.1 + r() * 0.8),
      y: this.rows,
      vy: -(this.rows * 1.4 + r() * this.rows * 0.5),
      top: this.rows * (0.15 + r() * 0.35),
      hue,
      burst,
      size,
    });
  }

  private explode(x: number, y: number, hue: Hue, burst: Burst, size: number) {
    const r = this.random;
    const scale = Math.min(this.cols, this.rows * 2) * 0.5 * size;
    const count = burst === 'ring' ? 36 : burst === 'crackle' ? 28 : burst === 'willow' ? 26 : 32;
    for (let k = 0; k < count && this.sparks.length < SPARKS_MAX; k++) {
      const angle = burst === 'ring' ? (k / count) * Math.PI * 2 : r() * Math.PI * 2;
      const speed =
        scale * (burst === 'ring' ? 1 : 0.35 + r() * 0.75) * (burst === 'willow' ? 0.4 : 1);
      const life = burst === 'willow' ? 2.4 + r() : 1 + r() * 0.8;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        // Dots are twice as tall as wide, so the burst is squashed to look round.
        vy: Math.sin(angle) * speed * 1.6,
        life,
        max: life,
        hue,
        drag: burst === 'willow' ? 2.4 : 1.6,
        flicker: burst === 'crackle',
      });
    }
  }

  step(dt: number, mood: Mood) {
    if (!this.cols) return;
    this.working = mood.working;
    this.idle += dt;
    // Working without anything to show, a small shell goes up now and then.
    if (mood.working && this.idle > 3 && !this.shells.length) {
      this.idle = 0;
      this.launch({ session: this.random() }, 'peony', 0.6);
    }
    for (const s of this.shells) {
      s.y += s.vy * dt;
      s.vy += GRAVITY * 0.4 * dt;
      // A trail of fading sparks behind the rising shell.
      if (this.sparks.length < SPARKS_MAX && this.random() < dt * 40)
        this.sparks.push({
          x: s.x,
          y: s.y + 1,
          vx: 0,
          vy: 4,
          life: 0.3,
          max: 0.3,
          hue: s.hue,
          drag: 4,
          flicker: false,
        });
    }
    for (const s of this.shells.filter((s) => s.y <= s.top || s.vy >= 0)) {
      this.idle = 0;
      this.explode(s.x, s.y, s.hue, s.burst, s.size);
    }
    this.shells = this.shells.filter((s) => s.y > s.top && s.vy < 0);
    for (const p of this.sparks) {
      const drag = Math.exp(-p.drag * dt);
      p.vx *= drag;
      p.vy = p.vy * drag + GRAVITY * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
    }
    this.sparks = this.sparks.filter((p) => p.life > 0 && p.y < this.rows + 4);
  }

  draw(grid: Grid, x: number, y: number, w: number, h: number, paints: Paints, t: number) {
    const canvas = dotCanvas(grid, x, y, w, h);
    [this.cols, this.rows] = [canvas.cols, canvas.rows];
    const { plot, fg } = canvas;
    const colorOf = (hue: Hue): Rgb =>
      typeof hue === 'object' ? tone(paints.stops, hue.session) : paints.kinds[hue];
    const frame = Math.floor(t * 10);
    // The sky: a few stars that twinkle, more and brighter while the session works.
    const stars = Math.floor((this.cols * this.rows) / (this.working ? 60 : 110));
    for (let k = 0; k < stars; k++) {
      const twinkle = hash(k, frame >> 1, 41);
      if (twinkle < 0.4) continue;
      plot(
        hash(k, 1, 7) * this.cols,
        hash(k, 2, 7) * this.rows * 0.8,
        fg,
        (twinkle - 0.4) * (this.working ? 0.6 : 0.35),
      );
    }
    for (const s of this.shells) plot(s.x, s.y, mix(colorOf(s.hue), fg, 0.6), 1);
    this.sparks.forEach((p, k) => {
      const age = 1 - p.life / p.max;
      if (p.flicker && hash(k, frame, 5) < 0.4) return;
      // White hot at first, its own color in the middle, fading as it dies.
      const color = age < 0.15 ? mix(fg, colorOf(p.hue), age / 0.15) : colorOf(p.hue);
      plot(p.x, p.y, color, Math.min(1, (p.life / p.max) * 1.6));
      if (age < 0.5) plot(p.x - p.vx * 0.03, p.y - p.vy * 0.03, color, 0.35 * (1 - age));
    });
    canvas.flush();
  }
}

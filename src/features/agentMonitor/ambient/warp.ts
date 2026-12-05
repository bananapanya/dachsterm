import { mix, type Rgb } from '../../../themes/adapters/agentMonitor';
import type { Grid } from '../grid';
import type { Kind } from '../stream';
import { dotCanvas, tone } from './canvas';
import type { Ambient, Mood, Paints, Pulse } from './types';

type Star = { x: number; y: number; z: number; hue: number };
type Comet = { x: number; y: number; vx: number; vy: number; life: number; hue: Kind | 'error' };
const STARS = 140;
/** Depth a star starts at; it is drawn larger and brighter as it nears. */
const FAR = 1;
const NEAR = 0.04;

/**
 * The warp scene: flying through stars as fast as the session writes, drifting at rest. Tool
 * calls streak past as comets in their kind's color; a new request jumps to hyperspace, the stars
 * drawn out into long lines; a failure flashes red and shakes the view; a finished turn slows to
 * a glide; a compaction pulls every star back to the middle before they spread again.
 */
export class Warp implements Ambient {
  private cols = 0;
  private rows = 0;
  private stars: Star[] = [];
  private comets: Comet[] = [];
  private speed = 0.05;
  private jump = 0;
  private shake = 0;
  private pull = 0;

  constructor(private readonly random: () => number) {
    for (let k = 0; k < STARS; k++) this.stars.push(this.star(FAR * this.random()));
  }

  private star(z: number): Star {
    const r = this.random;
    return { x: (r() - 0.5) * 2, y: (r() - 0.5) * 2, z: Math.max(NEAR * 2, z), hue: r() };
  }

  feed(pulse: Pulse) {
    if (pulse.kind === 'tool') this.comet(pulse.tool);
    else if (pulse.kind === 'error') {
      this.shake = 0.5;
      this.comet('error');
    } else if (pulse.kind === 'prompt') this.jump = 1.6;
    else if (pulse.kind === 'turnEnd') this.speed *= 0.4;
    else this.pull = 1.4;
  }

  private comet(hue: Kind | 'error') {
    if (!this.cols) return;
    const r = this.random;
    const fromLeft = r() < 0.5;
    this.comets.push({
      x: fromLeft ? -4 : this.cols + 4,
      y: this.rows * (0.1 + r() * 0.8),
      vx: (fromLeft ? 1 : -1) * this.cols * (0.6 + r() * 0.5),
      vy: (r() - 0.5) * this.rows * 0.4,
      life: 3,
      hue,
    });
  }

  step(dt: number, mood: Mood) {
    if (!this.cols) return;
    this.jump = Math.max(0, this.jump - dt);
    this.shake = Math.max(0, this.shake - dt);
    this.pull = Math.max(0, this.pull - dt);
    const cruise = mood.working ? 0.25 + Math.min(1.2, mood.outRate / 60) : 0.05;
    this.speed += (cruise - this.speed) * Math.min(1, dt * 1.5);
    const speed = this.speed + this.jump * 2.5;
    for (const s of this.stars) {
      s.z -= speed * dt;
      if (this.pull > 0) {
        s.x *= Math.exp(-dt * 3);
        s.y *= Math.exp(-dt * 3);
      }
      if (s.z < NEAR || (this.pull <= 0 && Math.abs(s.x) < 0.01 && Math.abs(s.y) < 0.01))
        Object.assign(s, this.star(FAR));
    }
    for (const c of this.comets) {
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.life -= dt;
    }
    this.comets = this.comets.filter((c) => c.life > 0 && c.x > -10 && c.x < this.cols + 10);
  }

  draw(grid: Grid, x: number, y: number, w: number, h: number, paints: Paints, t: number) {
    const canvas = dotCanvas(grid, x, y, w, h);
    [this.cols, this.rows] = [canvas.cols, canvas.rows];
    const { plot, fg } = canvas;
    const shake = this.shake > 0 ? Math.sin(t * 60) * this.shake * 3 : 0;
    const cx = this.cols / 2 + shake;
    const cy = this.rows / 2;
    // Dots are about as far apart down as across, so one scale serves both; a wide, low area
    // shows a band of the field, as a window would.
    const scale = Math.max(this.cols, this.rows) * 0.12;
    const speed = this.speed + this.jump * 2.5;
    const trail = Math.min(0.5, speed * 0.25);
    for (const s of this.stars) {
      const near = 1 - (s.z - NEAR) / (FAR - NEAR);
      const color: Rgb =
        this.shake > 0
          ? mix(paints.kinds.error, fg, 0.3)
          : mix(tone(paints.stops, s.hue), fg, near * 0.7);
      // A line from where the star was a moment ago to where it is, longer the faster it flies.
      const steps = Math.max(1, Math.round(trail * 20 * near));
      for (let k = 0; k <= steps; k++) {
        const z = s.z + (k / steps) * trail * s.z;
        const px = cx + (s.x / z) * scale;
        const py = cy + (s.y / z) * scale;
        plot(px, py, color, (0.25 + near * 0.75) * (1 - k / (steps + 1)));
      }
    }
    for (const c of this.comets) {
      const color = paints.kinds[c.hue];
      for (let k = 0; k < 10; k++)
        plot(c.x - c.vx * 0.012 * k, c.y - c.vy * 0.012 * k, k ? color : fg, 1 - k / 10);
    }
    canvas.flush();
  }
}

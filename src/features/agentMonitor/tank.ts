import { gradient, mix, paint, type Rgb } from '../../themes/adapters/agentMonitor';
import type { Grid } from './grid';
import type { Particle } from './scene';

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** A repeatable 0..1 noise per dot and frame, so the surface glitters without flicker. */
export function hash(a: number, b: number, c: number) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Height of the surface at column `i`, from three slow waves. */
export const wave = (i: number, t: number, phase: number) =>
  Math.sin(i * 0.42 - t * 2.3 + phase) * 0.55 +
  Math.sin(i * 0.93 + t * 3.4 + phase * 1.7) * 0.28 +
  Math.sin(i * 0.17 + t * 1.1 + phase * 0.6) * 0.45;

export type Tank = {
  level: number;
  activity: number;
  phase: number;
  seed: number;
  stops: readonly Rgb[];
  selected?: boolean;
  /** A subagent's small vial: lower waves, no warning line. */
  mini?: boolean;
  /** The subagent finished: drawn pale while it blinks out. */
  flash?: boolean;
  particles?: readonly Particle[];
};

/**
 * An open-top cylinder: sides and bottom only. The level is the context in use, the waves are the
 * activity, splashes and bubbles are output and tool events. Over 80% the surface turns the
 * warning color.
 */
export function drawTank(
  grid: Grid,
  o: Tank,
  x: number,
  y: number,
  w: number,
  h: number,
  t: number,
) {
  const { g, cw, ch, palette: p } = grid;
  const fg = p.foreground;
  const left = Math.round(x * cw + cw * 0.5) + 0.5;
  const right = Math.round((x + w) * cw - cw * 0.5) + 0.5;
  const top = Math.round(y * ch + ch * 0.3) + 0.5;
  const bottom = Math.round((y + h) * ch - ch * 0.35) + 0.5;
  g.strokeStyle = o.selected ? p.glassSelected : p.glass;
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(left, top);
  g.lineTo(left, bottom - 5);
  g.quadraticCurveTo(left, bottom, left + 5, bottom);
  g.lineTo(right - 5, bottom);
  g.quadraticCurveTo(right, bottom, right, bottom - 5);
  g.lineTo(right, top);
  g.stroke();

  const ix0 = left + 3;
  const ix1 = right - 3;
  const iy0 = top + 2;
  const iy1 = bottom - 3;
  const dx = cw / 2;
  const dy = ch / 4;
  const cols = Math.max(2, Math.floor((ix1 - ix0) / dx));
  const rows = Math.max(4, Math.floor((iy1 - iy0) / dy));
  const ox = ix0 + (ix1 - ix0 - cols * dx) / 2;
  const dot = Math.max(1.6, Math.min(dx, dy) * 0.6);
  const padX = (dx - dot) / 2;
  const padY = (dy - dot) / 2;
  const surfaceRow = o.level * rows;
  const amplitude = (0.6 + Math.min(2, o.activity) * 2.6) * (o.mini ? 0.5 : 1);
  const band = Math.max(2, rows * (o.mini ? 0.1 : 0.16));
  const warn = !o.mini && o.level > 0.8;
  const frame = Math.floor(t * 7);
  const danger = Math.round(rows * 0.8);
  const empty = paint(fg, 0.06);
  const white = warn ? mix(p.warningRgb, fg, 0.4) : fg;

  for (let i = 0; i < cols; i++) {
    const surface = o.level <= 0.002 ? -1 : surfaceRow + amplitude * wave(i, t, o.phase);
    const px = ox + i * dx + padX;
    for (let j = 0; j < rows; j++) {
      const py = iy1 - (j + 1) * dy + padY;
      if (j >= surface) {
        g.fillStyle = j === danger && !o.mini ? paint(p.warningRgb, 0.4) : empty;
        g.fillRect(px, py, dot, dot);
        continue;
      }
      const depth = surface - j;
      const bayer = BAYER[(j & 3) * 4 + (i & 3)] / 16;
      let color: Rgb;
      let alpha: number;
      if (depth < band) {
        // The moving surface band: dots thin out and glitter toward the top.
        const d = depth / band;
        const twinkle = hash(i, j, frame + o.seed);
        if (bayer > d * 0.92 + 0.08 && twinkle > 0.12) {
          g.fillStyle = empty;
          g.fillRect(px, py, dot, dot);
          continue;
        }
        color = gradient(o.stops, Math.min(1, (j / rows) * 0.7 + 0.3 + (1 - d) * 0.35));
        if (warn) color = mix(color, p.warningRgb, 0.55 * (1 - d) + 0.25);
        if (depth < 1) color = mix(color, white, 0.55);
        alpha = 0.6 + 0.4 * twinkle;
      } else {
        // Below: deeper is denser, with a slow pulse rising through it.
        color = gradient(o.stops, (j / rows) * 0.78);
        const pulse = 0.5 + 0.5 * Math.sin(j * 0.55 - t * 3.2 + i * 0.05);
        alpha = 0.45 + 0.35 * bayer + 0.2 * pulse;
      }
      if (o.flash) color = mix(color, fg, 0.5);
      g.fillStyle = paint(color, alpha);
      g.fillRect(px, py, dot, dot);
    }
  }
  for (const particle of o.particles ?? []) {
    if (particle.h === null) continue;
    const i = Math.round(particle.u * (cols - 1));
    const j = Math.round(particle.h * rows);
    if (i < 0 || i >= cols || j < 0 || j >= rows + 3) continue;
    g.fillStyle = particle.splash ? paint(warn ? p.warningRgb : fg, 0.9) : paint(fg, 0.6);
    g.fillRect(ox + i * dx + padX, iy1 - (j + 1) * dy + padY, dot, dot);
  }
}

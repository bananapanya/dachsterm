import { gradient, mix, paint, toRgb, type Rgb } from '../../themes/adapters/agentMonitor';
import type { Ember } from './embers';
import type { Grid } from './grid';
import type { Particle } from './scene';

/** A repeatable 0..1 noise per dot and frame, so the surface glitters without flicker. */
export function hash(a: number, b: number, c: number) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** How stirred a tank is, 0 to 1, from an actor's activity (which peaks near 2.2). */
export const stirOf = (activity: number) => Math.max(0, Math.min(1, activity / 1.5));

/**
 * The surface's height above the bottom at column `i`, in rows: two waves running against each
 * other, higher and faster the more the tank is stirred. `swell` scales the waves (a subagent's
 * vial is calmer, a draining tank rougher). An empty tank has no surface.
 */
export function surfaceAt(
  level: number,
  rows: number,
  stir: number,
  i: number,
  t: number,
  phase: number,
  swell = 1,
) {
  if (level <= 0.002) return 0;
  const amplitude = (1 + stir * 3.8) * swell;
  const speed = 1.6 + stir * 5;
  return (
    Math.min(1, level) * rows +
    amplitude * Math.sin(i * 0.42 + t * speed + phase) +
    amplitude * 0.5 * Math.sin(i * 0.22 - t * speed * 1.3 + phase * 0.6)
  );
}

/**
 * Bubble `k` at `t`: its column as a share of the width and its height in rows, or null while it
 * waits under the bottom for its next rise. Each rise starts at a new column. A draining tank's
 * bubbles go down instead.
 */
export function bubbleAt(
  k: number,
  seed: number,
  t: number,
  stir: number,
  surface: number,
  sinking = false,
) {
  const speed = (8 + hash(k, seed, 1) * 18) * (0.4 + stir) * (sinking ? 2 : 1);
  const span = surface + 2;
  const period = span * (1.15 + hash(k, seed, 2) * 0.6);
  const run = t * speed + hash(k, seed, 3) * period;
  const pass = Math.floor(run / period);
  const travelled = run - pass * period;
  if (travelled > span) return null;
  const row = sinking ? surface - 1.5 - travelled : travelled - 1;
  if (row < 0 || row > surface - 1.5) return null;
  return { u: hash(k, seed, pass + 5), row };
}

export type Tank = {
  level: number;
  activity: number;
  phase: number;
  seed: number;
  stops: readonly Rgb[];
  selected?: boolean;
  /** A subagent's small vial: lower waves, fewer bubbles, no warning marks or embers. */
  mini?: boolean;
  /** The subagent finished: drawn pale while it blinks out. */
  flash?: boolean;
  /** The session is compacting its context: the surface churns and the bubbles go down. */
  draining?: boolean;
  particles?: readonly Particle[];
  /** Embers rising from the surface while the session writes. */
  embers?: readonly Ember[];
  /** The flash when the session starts working, 0 to 1: the liquid lights up from its surface. */
  glow?: number;
};

/**
 * A glass tube of liquid. The level is the context in use; the waves and the rising bubbles are
 * the activity, splashes are output and tool events. The liquid is brightest at its surface and
 * darkens with depth. Over 80% it turns the warning color and embers jump above it. While the
 * session writes, embers rise from the surface to the top of the tube.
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
  const dx = cw / 2;
  const dy = ch / 4;
  const left = x * cw + cw * 0.5;
  const right = (x + w) * cw - cw * 0.5;
  const top = y * ch + ch * 0.3;
  const bottom = Math.round((y + h) * ch - ch * 0.35);
  const cols = Math.max(2, Math.floor((right - left) / dx) - 1);
  const rows = Math.max(4, Math.floor((bottom - 2 - top) / dy));
  const ix0 = left + (right - left - cols * dx) / 2;
  const iy1 = bottom - 2;
  const colX = (i: number) => Math.round(ix0 + i * dx);
  const rowY = (j: number) => Math.round(iy1 - j * dy);
  const cell = (i: number, j: number, color: string) => {
    const x0 = colX(i);
    const y0 = rowY(j + 1);
    g.fillStyle = color;
    g.fillRect(x0, y0, colX(i + 1) - x0, rowY(j) - y0);
  };

  // The tube: dotted walls and a solid bottom, as an outline of glass.
  const wallL = Math.round(ix0) - 2;
  const wallR = Math.round(ix0 + cols * dx) + 1;
  g.fillStyle = o.selected ? p.title : p.line;
  for (let j = 0; j < rows; j += 2) {
    const y0 = rowY(j + 1);
    g.fillRect(wallL, y0, 1, rowY(j) - y0);
    g.fillRect(wallR, y0, 1, rowY(j) - y0);
  }
  g.fillRect(wallL, bottom, wallR - wallL + 1, 1);
  const warn = !o.mini && o.level > 0.8;
  if (!o.mini) {
    const mark = rowY(Math.round(rows * 0.8));
    g.fillStyle = paint(p.warningRgb, warn ? 0.9 : 0.5);
    g.fillRect(wallL - 2, mark, 3, 1);
    g.fillRect(wallR, mark, 3, 1);
  }

  const stir = stirOf(o.activity);
  const swell = (o.mini ? 0.5 : 1) * (o.draining ? 1.8 : 1);
  const level = Math.min(1, o.level) * rows;
  const tops: number[] = [];
  let lowest = rows;
  for (let i = 0; i < cols; i++) {
    const s = surfaceAt(o.level, rows, stir, i, t, o.phase, swell);
    const at = Math.max(0, Math.min(rows, Math.round(s)));
    tops.push(at);
    lowest = Math.min(lowest, at);
  }
  if (tops.every((v) => v === 0)) return;

  // Brightest just under the surface, half as bright at the bottom.
  const glow = o.glow ?? 0;
  const shade = (j: number) => {
    const height = Math.max(0, Math.min(1, j / Math.max(1, level)));
    let c = gradient(o.stops, 0.3 + 0.5 * height);
    if (warn) c = mix(c, p.warningRgb, 0.3 + 0.35 * height);
    if (glow > 0) c = mix(c, fg, glow * 0.5 * height);
    return o.flash ? mix(c, fg, 0.5) : c;
  };
  const body: string[] = [];
  for (let j = 0; j < rows; j++) body.push(paint(shade(j), 1));
  const frame = Math.floor(t * 20);
  const surfaceColor = (i: number, j: number) => {
    // Hot liquid flickers at its surface; a calm one keeps a steady glint.
    const flicker = warn ? 0.5 + 0.5 * hash(i * 31, frame >> 1, o.seed) : 0.75;
    return paint(mix(shade(j), fg, Math.max(0.55 * flicker, glow)), 1);
  };

  // Rows every column fills are drawn whole; the band the waves cross, column by column.
  for (let j = 0; j < lowest - 1; j++) {
    const y0 = rowY(j + 1);
    g.fillStyle = body[j];
    g.fillRect(colX(0), y0, colX(cols) - colX(0), rowY(j) - y0);
  }
  for (let i = 0; i < cols; i++) {
    for (let j = Math.max(0, lowest - 1); j < tops[i]; j++)
      cell(i, j, j === tops[i] - 1 ? surfaceColor(i, j) : body[j]);
  }

  const glint = (i: number, j: number) => {
    if (i < 0 || i >= cols || j < 0 || j + 1 >= tops[i]) return;
    cell(i, j, p.background);
    cell(i, j + 1, paint(mix(fg, shade(j), 0.4), 1));
  };
  // Rising bubbles, as many as the tank is stirred: a hole with a glint above it.
  if (o.level > 0.05 && stir > 0.02) {
    const count = Math.ceil(stir * (o.mini ? 2 : 5));
    for (let k = 0; k < count; k++) {
      const b = bubbleAt(k, o.seed, t, stir, level, o.draining);
      if (!b) continue;
      const wobble = Math.sin(t * 3 + k * 2) * 0.6;
      glint(Math.round(1 + b.u * Math.max(1, cols - 3) + wobble), Math.floor(b.row));
    }
  }
  for (const particle of o.particles ?? []) {
    if (particle.h === null) continue;
    const i = Math.round(particle.u * (cols - 1));
    const j = Math.round(particle.h * rows);
    if (i < 0 || i >= cols) continue;
    if (!particle.splash) glint(i, j);
    else if (j >= tops[i] && j < rows + 3) cell(i, j, paint(warn ? p.warningRgb : fg, 0.9));
  }

  // Writing: embers rise from the surface, the warning color turning white as they climb.
  for (const ember of o.embers ?? []) {
    const i = Math.round(ember.u * (cols - 1));
    const j = Math.round(ember.h * rows);
    if (i < 0 || i >= cols || j < tops[i] || j >= rows) continue;
    const climb = Math.max(0, Math.min(1, (ember.h - o.level) / Math.max(0.05, 1 - o.level)));
    const c = mix(p.warningRgb, fg, climb);
    cell(i, j, paint(c, 1));
    if (j - 1 >= tops[i]) cell(i, j - 1, paint(c, 0.45));
  }

  // Overheated: embers jump above the surface.
  if (warn) {
    const hot = toRgb(p.error);
    const step = Math.floor(frame / 3);
    for (let i = 0; i < cols; i++) {
      const r = hash(i * 97, o.seed, step);
      if (r <= 0.86) continue;
      const up = 2 + Math.floor(hash(i, step, 7) * 9);
      if (tops[i] + up < rows) cell(i, tops[i] + up, paint(mix(hot, p.warningRgb, r), 1));
    }
  }
}

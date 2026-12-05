import { gradient, mix, paint, toRgb, type Rgb } from '../../themes/adapters/agentMonitor';
import { dotGrid } from './dots';
import type { Ember } from './embers';
import type { Grid } from './grid';
import type { Particle } from './scene';

/** A repeatable 0..1 noise per dot and frame, so the surface glitters without flicker. */
export function hash(a: number, b: number, c: number) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The tank's scale marks, as shares of the context window; the chart beside it uses the same. */
export const GUIDES = [0.25, 0.5, 0.75];
/** Over this share the liquid warns. */
export const WARN = 0.8;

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
  const amplitude = (0.5 + stir * 1.9) * swell;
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
 * A glass tube of liquid drawn in dots, like braille: dotted walls, the liquid as a dot grid that
 * is brightest at its surface and darkens with depth. The level is the context in use; the
 * ripple and the rising bubbles are the activity, splashes are output and tool events. While the
 * session works, embers rise from the surface; over 80% the liquid turns the warning color and
 * sparks jump above it.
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
  const { g, palette: p } = grid;
  const fg = p.foreground;
  // Dots sit as braille does in a terminal, so the liquid shows bands. Row j counts up from the
  // bottom; row -1 is the bottom of the glass, in the tank's last cell row.
  const cols = Math.max(4, w * 2);
  const rows = Math.max(4, h * 4 - 1);
  const dots = dotGrid(grid, x, y);
  const radius = dots.radius;
  const path = (i: number, j: number, r = radius) => dots.path(i, rows - 1 - j, r);
  const dotAt = (i: number, j: number) => {
    g.beginPath();
    path(i, j);
    g.fill();
  };
  const dot = (i: number, j: number, color: string) => dots.dot(i, rows - 1 - j, color);

  // The tube: walls of every other dot and a bottom row, as an outline of glass. Column 0 and the
  // last are the walls; the liquid fills the columns between.
  const last = cols - 1;
  g.fillStyle = o.selected ? p.title : p.line;
  g.beginPath();
  for (let j = 0; j < rows; j += 2) {
    path(0, j);
    path(last, j);
  }
  for (let i = 0; i <= last; i++) path(i, -1);
  g.fill();
  const warn = !o.mini && o.level > WARN;
  if (!o.mini) {
    // The scale outside the left wall, and the warning share on both sides.
    g.fillStyle = p.faint;
    g.beginPath();
    for (const share of GUIDES) path(-1, Math.round(rows * share));
    g.fill();
    g.fillStyle = paint(p.warningRgb, warn ? 0.9 : 0.5);
    const mark = Math.round(rows * WARN);
    dotAt(-1, mark);
    dotAt(cols, mark);
  }

  const stir = stirOf(o.activity);
  const swell = (o.mini ? 0.5 : 1) * (o.draining ? 1.8 : 1);
  const level = Math.min(1, o.level) * rows;
  const tops: number[] = [0];
  for (let i = 1; i < last; i++) {
    const s = surfaceAt(o.level, rows, stir, i, t, o.phase, swell);
    tops.push(Math.max(0, Math.min(rows, Math.round(s))));
  }
  tops.push(0);
  if (tops.every((v) => v === 0)) return;

  // Brightest just under the surface, half as bright at the bottom.
  const glow = o.glow ?? 0;
  const back = toRgb(p.background);
  const shade = (j: number) => {
    const height = Math.max(0, Math.min(1, j / Math.max(1, level)));
    let c = gradient(o.stops, 0.55 + 0.4 * height);
    c = mix(back, c, 0.55 + 0.45 * height);
    if (warn) c = mix(c, p.warningRgb, 0.3 + 0.35 * height);
    if (glow > 0) c = mix(c, fg, glow * 0.5 * height);
    return o.flash ? mix(c, fg, 0.5) : c;
  };
  const frame = Math.floor(t * 20);
  // Row by row, so each row sets its color once.
  for (let j = 0; j < rows; j++) {
    g.fillStyle = paint(shade(j), 1);
    g.beginPath();
    for (let i = 1; i < last; i++) if (j < tops[i] - 1) path(i, j);
    g.fill();
  }
  // The surface glints; hot liquid flickers there.
  for (let i = 1; i < last; i++) {
    const j = tops[i] - 1;
    if (j < 0) continue;
    const flicker = warn ? 0.5 + 0.5 * hash(i * 31, frame >> 1, o.seed) : 0.75;
    dot(i, j, paint(mix(shade(j), fg, Math.max(0.55 * flicker, glow)), 1));
  }

  const inside = (i: number, j: number) => i >= 1 && i < last && j >= 0 && j + 1 < tops[i];
  const hole = (i: number, j: number) => {
    g.fillStyle = p.background;
    g.beginPath();
    path(i, j, radius + 0.6);
    g.fill();
  };
  // A bubble: a dot missing from the liquid with a bright one above it.
  const glint = (i: number, j: number) => {
    if (!inside(i, j)) return;
    hole(i, j);
    dot(i, j + 1, paint(mix(fg, shade(j), 0.4), 1));
  };
  if (o.level > 0.05 && stir > 0.02) {
    const count = Math.ceil(stir * (o.mini ? 2 : 5));
    for (let k = 0; k < count; k++) {
      const b = bubbleAt(k, o.seed, t, stir, level, o.draining);
      if (!b) continue;
      const wobble = Math.sin(t * 3 + k * 2) * 0.6;
      glint(Math.round(1 + b.u * Math.max(1, last - 2) + wobble), Math.floor(b.row));
    }
  }
  for (const particle of o.particles ?? []) {
    if (particle.h === null) continue;
    const i = 1 + Math.round(particle.u * Math.max(0, last - 2));
    const j = Math.round(particle.h * rows);
    if (!particle.splash) glint(i, j);
    else if (j >= tops[i] && j < rows + 3) dot(i, j, paint(warn ? p.warningRgb : fg, 0.9));
  }

  // Working: embers rise from the surface and flicker, the warning color turning to the
  // foreground as they climb, a short tail under each, fading near the top.
  (o.embers ?? []).forEach((ember, k) => {
    const i = 1 + Math.round(ember.u * Math.max(0, last - 2));
    const j = Math.round(ember.h * rows);
    if (j < tops[i] || j >= rows) return;
    const climb = Math.max(0, Math.min(1, (ember.h - o.level) / Math.max(0.05, 1 - o.level)));
    const flicker = 0.8 + 0.2 * hash(k, frame >> 1, o.seed);
    const fade = climb > 0.8 ? (1 - climb) * 5 : 1;
    const c = mix(p.warningRgb, fg, climb);
    dot(i, j, paint(c, flicker * fade));
    if (j - 1 >= tops[i]) dot(i, j - 1, paint(c, 0.45 * flicker * fade));
  });

  // Overheated: sparks jump above the surface.
  if (warn) {
    const hot = toRgb(p.error);
    const step = Math.floor(frame / 3);
    for (let i = 1; i < last; i++) {
      const r = hash(i * 97, o.seed, step);
      if (r <= 0.86) continue;
      const up = 1 + Math.floor(hash(i, step, 7) * 5);
      if (tops[i] + up < rows) dot(i, tops[i] + up, paint(mix(hot, p.warningRgb, r), 1));
    }
  }
}

import { gradient, mix, paint, type Rgb } from '../../themes/adapters/agentMonitor';
import type { Grid } from './grid';
import type { Particle } from './scene';

/** Half-width katakana, digits and a few signs, as on a falling-code screen. */
const GLYPHS = [...'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789:=+*<>'];

/** A repeatable 0..1 noise per glyph and frame, so the code changes without flicker. */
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

/**
 * Column `i`'s falling stream at `t`: its head in rows from the top (past the bottom between
 * passes) and the number of its pass, which decides whether the pass shows. Busier falls faster,
 * up to an `activity` of 5.
 */
export function stream(
  i: number,
  seed: number,
  t: number,
  rows: number,
  activity: number,
  trail: number,
) {
  const speed = (4 + 8 * hash(i, seed, 1)) * (0.35 + Math.min(5, activity) * 0.8);
  const period = rows + trail + rows * (0.3 + hash(i, seed, 2));
  const run = t * speed + hash(i, seed, 3) * period;
  const pass = Math.floor(run / period);
  return { head: run - pass * period, pass };
}

export type Pool = {
  level: number;
  activity: number;
  phase: number;
  seed: number;
  stops: readonly Rgb[];
  selected?: boolean;
  /** A subagent's narrow pool: lower waves, no rain above it and no warning line. */
  mini?: boolean;
  /** The subagent finished: drawn pale while it blinks out. */
  flash?: boolean;
  /** The session is compacting its context: every stream rushes down, as if the pool drained. */
  draining?: boolean;
  particles?: readonly Particle[];
};

/**
 * A pool of falling code with no walls. The level is the context in use and the waves are the
 * activity: streams fall through the pool and, the busier the session, through the air above it
 * too. Splashes and bubbles are output and tool events. Over 80% the surface turns the warning
 * color.
 */
export function drawRain(
  grid: Grid,
  o: Pool,
  x: number,
  y: number,
  w: number,
  h: number,
  t: number,
) {
  const { g, cw, ch, palette: p } = grid;
  const fg = p.foreground;
  const x0 = x * cw + cw * 0.5;
  const x1 = (x + w) * cw - cw * 0.5;
  const bottom = (y + h) * ch - ch * 0.35;
  const size = Math.max(8, Math.round(ch * 0.58));
  const dx = cw;
  const dy = size + 1;
  const cols = Math.max(2, Math.floor((x1 - x0) / dx));
  const rows = Math.max(4, Math.floor((bottom - y * ch - ch * 0.3) / dy));
  const ox = x0 + (x1 - x0 - cols * dx) / 2 + dx / 2;
  const cy = (j: number) => bottom - (j + 0.5) * dy;
  const amplitude = (0.4 + Math.min(2, o.activity) * 1.6) * (o.mini ? 0.5 : 1);
  const warn = !o.mini && o.level > 0.8;
  const danger = Math.round(rows * 0.8);
  const trail = o.mini ? 3 : Math.max(5, Math.round(rows * 0.45));
  const busy = Math.min(1, o.activity);
  const airDensity = o.mini || o.draining ? 0 : 0.1 + 0.55 * busy;
  const poolDensity = o.draining ? 1 : 0.35 + 0.45 * busy;
  // Draining falls at the fastest pace, and faster still.
  const flow = o.draining ? 5 : o.activity;
  const dot = Math.max(1.5, Math.min(dx, dy) * 0.2);
  const empty = paint(fg, o.selected ? 0.18 : 0.07);
  const white = warn ? mix(p.warningRgb, fg, 0.4) : fg;
  // The streams' color: the session's own color near its brightest, short of the text color.
  const top = gradient(o.stops, 0.8);
  const glyph = (i: number, j: number, rate: number) =>
    GLYPHS[
      Math.floor(hash(i, j, Math.floor(t * rate + hash(j, i, o.seed) * 7) + o.seed) * GLYPHS.length)
    ];
  g.save();
  g.font = grid.fontOf(size);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const put = (text: string, i: number, j: number, color: Rgb, alpha: number) => {
    g.fillStyle = paint(color, alpha);
    g.fillText(text, ox + i * dx, cy(j), dx);
  };

  for (let i = 0; i < cols; i++) {
    const surface = o.level <= 0.002 ? -1 : o.level * rows + amplitude * wave(i, t, o.phase);
    const s = stream(i, o.seed, t, rows, flow, trail);
    const airLit = hash(i, o.seed, s.pass + 11) < airDensity;
    const poolLit = hash(i, o.seed, s.pass + 23) < poolDensity;
    for (let j = 0; j < rows; j++) {
      // Rows behind the head, counted up from it.
      const behind = s.head - (rows - 1 - j);
      const glow = behind >= 0 && behind < trail ? 1 - behind / trail : 0;
      const head = behind >= 0 && behind < 1;
      if (j >= surface) {
        if (glow > 0 && airLit)
          put(
            glyph(i, j, head ? 20 : 3),
            i,
            j,
            head ? white : mix(gradient(o.stops, 0.55), top, glow),
            head ? 0.95 : 0.12 + 0.7 * glow,
          );
        else {
          g.fillStyle = j === danger && !o.mini ? paint(p.warningRgb, 0.45) : empty;
          g.fillRect(ox + i * dx - dot / 2, cy(j) - dot / 2, dot, dot);
        }
        continue;
      }
      const depth = surface - j;
      // The still code under the streams stays dark, so the falling streams stand out.
      let color = gradient(o.stops, (j / rows) * 0.6 + 0.15);
      let alpha = 0.14 + 0.14 * hash(i, j, o.seed);
      let rate = 0.4 + Math.min(2, o.activity) * 0.5;
      if (depth < 1) {
        // The surface: the brightest glyphs, changing fastest.
        color = mix(top, white, 0.35);
        alpha = 0.95;
        rate = 10;
      } else if (glow > 0 && poolLit) {
        color = head ? mix(top, white, 0.6) : mix(gradient(o.stops, 0.6), top, glow);
        alpha = head ? 1 : 0.3 + 0.65 * glow;
        rate = 6;
      }
      if (warn) color = mix(color, p.warningRgb, depth < 2 ? 0.7 : 0.25);
      if (o.flash) color = mix(color, fg, 0.5);
      put(glyph(i, j, rate), i, j, color, alpha);
    }
  }
  for (const particle of o.particles ?? []) {
    if (particle.h === null) continue;
    const i = Math.round(particle.u * (cols - 1));
    const j = Math.round(particle.h * rows);
    if (i < 0 || i >= cols || j < 0 || j >= rows) continue;
    const color = particle.splash && warn ? p.warningRgb : fg;
    put(glyph(i, j, 12), i, j, color, particle.splash ? 0.95 : 0.7);
  }
  g.restore();
}

import { gradient, mix, paint, toRgb, type Rgb } from '../../themes/adapters/agentMonitor';
import { tr, type MessageKey } from '../../lib/i18n';
import { cellLength, clockTime, formatCount, formatSpan } from './format';
import type { Grid } from './grid';
import type { Scene } from './scene';
import { limitsOf, modelShares, runOutAt, type Family, type Limit } from './usage';

const TAU = Math.PI * 2;

/**
 * The tokens column `i` of `columns` stands for: the sum of its buckets when the series is longer
 * than the graph, and one bucket repeated when it is shorter. The last column always ends at the
 * newest bucket.
 */
export function columnTotal(series: readonly number[], i: number, columns: number) {
  const from = Math.floor((i * series.length) / columns);
  const to = Math.max(from + 1, Math.floor(((i + 1) * series.length) / columns));
  let sum = 0;
  for (let b = from; b < to; b++) sum += series[b] ?? 0;
  return sum;
}

/** Every session's series added bucket by bucket. */
export function totalSeries(series: readonly (readonly number[])[]) {
  const out: number[] = [];
  for (const s of series) s.forEach((v, b) => (out[b] = (out[b] ?? 0) + v));
  return out;
}

const windowLabel: Record<Limit['window'], MessageKey> = {
  fiveHour: 'agentMonitor.usageFiveHour',
  sevenDay: 'agentMonitor.usageSevenDay',
};

/** What eases between frames: the rings' shown values and the wave's heights. */
type Motion = { ring: number[]; wave: number[] };
const motions = new WeakMap<Scene, Motion>();

type Colors = {
  bg: Rgb;
  text: Rgb;
  good: Rgb;
  warn: Rgb;
  hot: Rgb;
  cool: Rgb;
  models: Record<Family, Rgb>;
};

function colorsOf(grid: Grid): Colors {
  const p = grid.palette;
  return {
    bg: toRgb(p.background),
    text: p.foreground,
    good: toRgb(p.green),
    warn: p.warningRgb,
    hot: toRgb(p.error),
    cool: toRgb(p.cyan),
    models: {
      fable: toRgb(p.character),
      opus: toRgb(p.magenta),
      sonnet: toRgb(p.blue),
      haiku: toRgb(p.green),
    },
  };
}

/** The color of a use from 0 to 1: calm, then the warning color, then the error color. */
const levelColor = (c: Colors, v: number) => gradient([c.good, c.good, c.warn, c.hot], v);
const innerColor = (c: Colors, v: number) => gradient([c.cool, c.cool, c.warn], v);

/**
 * The account's usage as rings and a wave. The outer ring is the most used limit and the inner
 * one the next; with only one limit the inner ring shows each model's share of the output tokens.
 * A comet runs around the used part and its end pulses. Beside the rings: each limit with its reset
 * (and, for five hours, when the pace would use it up), the models' output tokens, and every
 * session's new tokens of the last half hour as a wave, the newest at the right.
 */
export function drawUsage(grid: Grid, scene: Scene, area: number[], nowMs: number, dt: number) {
  const [x, y, w, h] = area;
  if (h < 3 || w < 12) return;
  const { g, cw, ch, palette: p } = grid;
  const c = colorsOf(grid);
  const t = scene.clock;
  const usage = scene.snapshot?.usage;
  const limits = limitsOf(usage);
  let motion = motions.get(scene);
  if (!motion) motions.set(scene, (motion = { ring: [], wave: [] }));
  const ease = dt > 0 ? 1 - Math.exp(-dt * 2.5) : 1;
  const shown = limits.map((l, i) => {
    const v = (motion.ring[i] ?? 0) + (l.used - (motion.ring[i] ?? 0)) * ease;
    motion.ring[i] = v;
    return v;
  });
  motion.ring.length = limits.length;
  const has = limits.length > 0;
  const shares = modelShares(scene.actors.map((a) => a.session));
  const sharesTotal = shares.reduce((s, m) => s + m.output, 0);
  const bounds: number[] = [];
  let acc = 0;
  for (const m of shares) bounds.push((acc += m.output / Math.max(1, sharesTotal)));

  // The ring's size: the zone's height, leaving the side its room.
  let rr = Math.min(h, 14);
  if (w < rr * 2 + 16) rr = Math.max(3, Math.min(h, Math.floor((w - 16) / 2)));
  const side = w - rr * 2 - 2 >= 13;
  const ringX = side ? x : x + Math.floor((w - rr * 2) / 2);
  const ringY = y + Math.floor((h - rr) / 2);
  const pw = cw / 2;
  const ph = ch / 4;
  const n = rr * 4;
  const center = n / 2 - 0.5;
  const ro = n / 2 - 0.5;
  const outerBand = Math.max(2.2, ro * 0.16);
  const ri = ro - Math.max(ro * 0.3, 5);
  const innerBand = Math.max(1.4, ro * 0.1);
  const comet = (t * 0.22) % 1;
  const scan = (t * 0.35) % 1;
  const dot = (px: number, py: number, color: string) => {
    const x0 = Math.round(ringX * cw + px * pw);
    const y0 = Math.round(ringY * ch + py * ph);
    g.fillStyle = color;
    g.fillRect(
      x0,
      y0,
      Math.round(ringX * cw + (px + 1) * pw) - x0,
      Math.round(ringY * ch + (py + 1) * ph) - y0,
    );
  };
  for (let py = 0; py < n; py++) {
    for (let px = 0; px < n; px++) {
      const dx = px - center;
      const dy = py - center;
      const r = Math.hypot(dx, dy);
      const outer = r <= ro && r > ro - outerBand;
      const inner = r <= ri && r > ri - innerBand;
      if (!outer && !inner) continue;
      let a = Math.atan2(dx, -dy) / TAU;
      if (a < 0) a += 1;
      const dotted = (px + py * 2) % 3 === 0;
      if (!has) {
        // No limits yet: an arc sweeps around, looking for them.
        const d = (a - scan + 1) % 1;
        const dd = outer ? 1 - d : d;
        if (dd < 0.28) dot(px, py, paint(mix(c.bg, c.cool, 0.25 + 0.75 * (1 - dd / 0.28)), 1));
        else if (dotted) dot(px, py, p.faint);
        continue;
      }
      if (inner && shown.length < 2) {
        // One limit only: the inner ring is each model's share of the output tokens.
        if (!shares.length) {
          if (dotted) dot(px, py, p.faint);
          continue;
        }
        let k = bounds.findIndex((b) => a <= b);
        if (k < 0) k = bounds.length - 1;
        const start = k === 0 ? 0 : bounds[k - 1];
        if (a - start < 0.012 && bounds[k] - start < 0.99) continue;
        const shimmer = 0.5 + 0.5 * Math.sin(a * 40 - t * 2.5);
        dot(px, py, paint(mix(c.bg, c.models[shares[k].family], 0.7 + 0.3 * shimmer), 1));
        continue;
      }
      const fill = outer ? shown[0] : shown[1];
      if (a > fill) {
        if (dotted) dot(px, py, p.faint);
        continue;
      }
      // A comet head runs around the used part, and the end pulses.
      const span = Math.max(0.05, fill);
      const head = comet * span;
      const back = (head - a + (a > head ? fill : 0)) / span;
      const glow = Math.max(0, 1 - back * 3);
      const tip = fill - a < 0.012 ? 0.5 + 0.5 * Math.sin(t * 5) : 0;
      const base = outer ? levelColor(c, a) : innerColor(c, a);
      const color = mix(mix(c.bg, base, outer ? 0.82 : 0.66), c.text, 0.75 * Math.max(glow, tip));
      dot(px, py, paint(color, 1));
    }
  }

  // The most used limit's number in the middle.
  const middle = ringX + rr;
  const mid = ringY + Math.floor((rr - 1) / 2);
  const centered = (row: number, text: string, color: string) =>
    grid.text(middle - Math.floor(cellLength(text) / 2), row, text, color);
  if (has) {
    centered(
      mid,
      `${Math.round(shown[0] * 100)}%`,
      paint(mix(levelColor(c, shown[0]), c.text, 0.35), 1),
    );
    if (rr >= 6) centered(mid + 1, tr(windowLabel[limits[0].window]), p.dim);
  } else
    centered(mid, '· ·', paint(mix(c.bg, toRgb(p.dim), 0.5 + 0.5 * Math.abs(Math.sin(t * 2))), 1));
  if (!side) return;

  const sx = x + rr * 2 + 2;
  const sw = w - rr * 2 - 2;
  const end = x + w;
  const right = (row: number, text: string, color: string) =>
    grid.text(end - cellLength(text), row, text, color);
  let row = y;
  const twoLine = h >= 8;
  limits.forEach((limit, i) => {
    const v = shown[i];
    const color = paint(i === 0 ? levelColor(c, v) : innerColor(c, v), 1);
    grid.text(sx, row, '●', color);
    grid.text(sx + 2, row, tr(windowLabel[limit.window]), i === 0 ? p.text : p.dim);
    right(
      row,
      `${Math.round(v * 100)}%`,
      paint(mix(i === 0 ? levelColor(c, v) : innerColor(c, v), c.text, 0.4), 1),
    );
    const reset =
      limit.resetsAt === null
        ? ''
        : tr('agentMonitor.resetIn', { span: formatSpan((limit.resetsAt - nowMs) / 1000) });
    const runOut = limit.window === 'fiveHour' ? runOutAt(scene.usage, limit.resetsAt) : null;
    const pace =
      runOut === null ? '' : tr('agentMonitor.runOutAt', { time: clockTime(runOut).slice(0, 5) });
    if (twoLine && (reset || pace)) {
      row++;
      if (reset) right(row, reset, p.dim);
      const room = sw - 2 - (reset ? cellLength(reset) + 1 : 0);
      if (pace && cellLength(pace) <= room) grid.text(sx + 2, row, pace, p.warning);
    } else if (reset && sw >= 26) grid.text(sx + 9, row, reset, p.dim, end - sx - 9 - 5);
    row++;
  });
  if (!has) grid.text(sx, row++, tr('agentMonitor.usageWaiting'), p.dim, sw);

  // Output tokens per model, when more than one model is at work.
  const statY = y + h - 1;
  if (shares.length >= 2) {
    const room = Math.max(0, statY - row - 2);
    for (const m of shares.slice(0, Math.min(room, h >= 12 ? 4 : 2))) {
      const color = c.models[m.family];
      grid.text(sx, row, '●', paint(color, 1));
      grid.text(sx + 2, row, m.family, p.dim);
      right(row, formatCount(m.output), paint(mix(color, c.text, 0.45), 1));
      row++;
    }
  }

  // Every session's new tokens as a wave, mirrored about its middle, the newest at the right.
  const total = totalSeries(scene.actors.map((a) => a.session.series));
  const waveY = row + (statY - row >= 4 ? 1 : 0);
  const rowsAvailable = statY - waveY;
  if (rowsAvailable >= 1) {
    const columns = sw * 2;
    const height = rowsAvailable * 4;
    if (motion.wave.length !== columns) motion.wave = new Array<number>(columns).fill(0);
    const values = Array.from({ length: columns }, (_, i) => columnTotal(total, i, columns));
    const peak = Math.max(1, ...values);
    const half = height / 2;
    const sweep = ((t * 0.4) % 1) * (columns + 12) - 6;
    for (let i = 0; i < columns; i++) {
      motion.wave[i] += (Math.sqrt(values[i] / peak) - motion.wave[i]) * ease;
      const wobble = 1 + 0.1 * Math.sin(t * 2.6 + i * 0.55);
      const amplitude = Math.max(0.45, motion.wave[i] * wobble * half);
      const highlight = Math.max(0, 1 - Math.abs(i - sweep) / 5);
      const live = i === columns - 1 ? 0.4 + 0.4 * Math.sin(t * 4) : 0;
      const x0 = Math.round(sx * cw + i * pw);
      const x1 = Math.round(sx * cw + (i + 1) * pw);
      for (let j = 0; j < height; j++) {
        const d = Math.abs(j + 0.5 - half);
        if (d > amplitude) continue;
        const shade = mix(c.bg, gradient([c.good, c.cool], d / half), 0.45 + 0.5 * (i / columns));
        g.fillStyle = paint(mix(shade, c.text, Math.max(highlight * 0.6, live)), 1);
        const y0 = Math.round(waveY * ch + j * ph);
        g.fillRect(x0, y0, x1 - x0, Math.round(waveY * ch + (j + 1) * ph) - y0);
      }
    }
  }
  const lastMinute = total.slice(-6).reduce((s, v) => s + v, 0);
  const sum = total.reduce((s, v) => s + v, 0);
  const rate = tr('agentMonitor.perMinute', { value: formatCount(lastMinute) });
  grid.text(sx, statY, rate, p.text);
  const tail = tr('agentMonitor.usageTail', {
    total: formatCount(sum),
    count: scene.actors.length,
  });
  const short = `Σ${formatCount(sum)}`;
  const fits = (s: string) => cellLength(rate) + 2 + cellLength(s) <= sw;
  if (fits(tail)) right(statY, tail, p.dim);
  else if (fits(short)) right(statY, short, p.dim);
}

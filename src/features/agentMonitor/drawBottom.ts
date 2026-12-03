import { gradient, paint } from '../../themes/adapters/agentMonitor';
import { tr, type MessageKey } from '../../lib/i18n';
import { conflictLines } from './conflicts';
import { drawDetail, stateLabel } from './drawDetail';
import { machineColor, machineName, sessionColors, type Geometry } from './drawTop';
import { cacheHit, cellLength, clipCells, clockTime, formatCount, formatSpan } from './format';
import type { Grid } from './grid';
import type { Actor, LogKind, Scene } from './scene';

type Column = { key: string; title: MessageKey; width: number; drop: number };
const COLUMNS: Column[] = [
  { key: 'number', title: 'agentMonitor.colNumber', width: 3, drop: 0 },
  { key: 'host', title: 'agentMonitor.colHost', width: 9, drop: 1 },
  { key: 'session', title: 'agentMonitor.colSession', width: 16, drop: 0 },
  { key: 'state', title: 'agentMonitor.colState', width: 11, drop: 0 },
  { key: 'context', title: 'agentMonitor.colContext', width: 18, drop: 0 },
  { key: 'age', title: 'agentMonitor.colAge', width: 6, drop: 3 },
  { key: 'cache', title: 'agentMonitor.colCache', width: 6, drop: 2 },
  { key: 'tools', title: 'agentMonitor.colTools', width: 6, drop: 2 },
  { key: 'errors', title: 'agentMonitor.colErrors', width: 5, drop: 1 },
  { key: 'subagents', title: 'agentMonitor.colSubagents', width: 5, drop: 3 },
  { key: 'tokens', title: 'agentMonitor.colTokens', width: 8, drop: 1 },
];

/** The columns that fit `width`, dropping the least needed first. */
export function fitColumns(width: number) {
  const on = COLUMNS.map(() => true);
  let total = COLUMNS.reduce((sum, c) => sum + c.width, 0);
  for (const level of [3, 2, 1])
    COLUMNS.forEach((c, i) => {
      if (total > width && c.drop === level && on[i]) {
        on[i] = false;
        total -= c.width;
      }
    });
  return COLUMNS.filter((_, i) => on[i]);
}

export function drawTable(
  grid: Grid,
  scene: Scene,
  selected: number,
  area: number[],
  nowMs: number,
  geometry: Geometry,
) {
  const [x, y, w, h] = area;
  const p = grid.palette;
  const t = scene.clock;
  const machines = new Map((scene.snapshot?.machines ?? []).map((m) => [m.id, m]));
  const columns = fitColumns(w);
  let cx = x;
  for (const c of columns) {
    grid.text(cx, y, tr(c.title), p.dim, c.width - 1);
    cx += c.width;
  }
  geometry.table = { x0: x * grid.cw, x1: (x + w) * grid.cw, y0: (y + 1) * grid.ch };
  const rows = Math.min(scene.actors.length, h - 1);
  const numbers = new Map(scene.actors.map((a) => [a.session.key, a.number]));
  const conflicts = scene.snapshot?.conflicts ?? [];
  const conflicted = new Set(conflicts.flatMap((c) => c.sessions));
  scene.actors.slice(0, rows).forEach((actor, k) => {
    const ry = y + 1 + k;
    const s = actor.session;
    const colors = sessionColors(grid, actor);
    if (k === selected) grid.band(x - 1, ry, w + 2, 1, p.selection);
    let cx = x;
    for (const c of columns) {
      const max = c.width - 1;
      switch (c.key) {
        case 'number':
          grid.text(
            grid.text(cx, ry, String(actor.number), colors.accent),
            ry,
            conflicted.has(s.key) ? '⇄' : '',
            p.warning,
          );
          break;
        case 'host': {
          const machine = machines.get(s.machine);
          grid.text(cx, ry, machineName(machine), machineColor(grid, machine), max);
          break;
        }
        case 'session':
          grid.text(cx, ry, clipCells(s.name, max), k === selected ? p.title : p.text, max);
          break;
        case 'state': {
          const [label, color] = stateLabel(grid, actor, t, nowMs);
          grid.text(cx, ry, label, color, max);
          break;
        }
        case 'context': {
          grid.gauge(cx, ry, 12, s.context.percent / 100, colors.stops);
          const value = `${s.context.windowKnown ? '' : '~'}${Math.round(s.context.percent)}%`;
          grid.text(cx + 13, ry, value, s.context.percent > 80 ? p.warning : p.text);
          break;
        }
        case 'age':
          grid.text(
            cx,
            ry,
            s.startedAt === null ? '-' : formatSpan((nowMs - s.startedAt) / 1000),
            p.dim,
          );
          break;
        case 'cache': {
          const hit = cacheHit(s.tokens);
          grid.text(
            cx,
            ry,
            hit === null ? '-' : `${Math.round(hit * 100)}%`,
            hit !== null && hit < 0.85 ? p.yellow : p.text,
          );
          break;
        }
        case 'tools':
          grid.text(cx, ry, String(s.tools), p.text);
          break;
        case 'errors':
          grid.text(cx, ry, String(s.errors), s.errors ? p.error : p.dim);
          break;
        case 'subagents': {
          const running = s.subagents.filter((a) => !a.finished).length;
          grid.text(cx, ry, String(running), running ? p.magenta : p.dim);
          break;
        }
        case 'tokens':
          grid.text(
            cx,
            ry,
            `${s.partial ? '≥' : ''}${formatCount(s.tokens.output + s.tokens.input + s.tokens.cacheCreation)}`,
            p.text,
          );
          break;
      }
      cx += c.width;
    }
  });
  const actor = scene.actors[selected];
  if (!actor) return;
  const lines = conflictLines(conflicts, actor.session.key, numbers);
  drawDetail(grid, actor, lines, [x, y + 2 + rows, w, h - 2 - rows], t, nowMs);
}

const logLabel: Record<LogKind, MessageKey> = {
  attach: 'agentMonitor.logAttach',
  end: 'agentMonitor.logEnd',
  prompt: 'agentMonitor.logPrompt',
  tool: 'agentMonitor.logTool',
  toolError: 'agentMonitor.logToolError',
  compact: 'agentMonitor.logCompact',
  subagentStart: 'agentMonitor.logSubagentStart',
  subagentEnd: 'agentMonitor.logSubagentEnd',
  waiting: 'agentMonitor.logWaiting',
  rateLimited: 'agentMonitor.logRateLimited',
};

export function drawLog(grid: Grid, scene: Scene, area: number[]) {
  const [x, y, w, h] = area;
  const p = grid.palette;
  const kindColor: Record<LogKind, string> = {
    attach: p.dim,
    end: p.dim,
    prompt: p.title,
    tool: p.cyan,
    toolError: p.error,
    compact: p.warning,
    subagentStart: p.magenta,
    subagentEnd: p.magenta,
    waiting: p.yellow,
    rateLimited: p.error,
  };
  const lines = scene.log.slice(-h);
  const colors = p.sessions;
  lines.forEach((line, i) => {
    const ry = y + h - lines.length + i;
    let cx = grid.text(x, ry, clockTime(line.at), p.dim);
    cx = grid.text(
      cx + 1,
      ry,
      `[${line.number}]`,
      colors[(line.number - 1) % colors.length].accent,
    );
    const label = tr(logLabel[line.kind]);
    grid.text(cx + 1, ry, label, kindColor[line.kind]);
    cx += 1 + Math.max(9, cellLength(label) + 1);
    const words = [line.name, line.text].filter(Boolean).join(' · ');
    grid.text(
      cx,
      ry,
      words,
      line.kind === 'attach' || line.kind === 'end' ? p.dim : p.text,
      w - (cx - x),
    );
  });
}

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

/** Every session's new tokens, stacked in its color; at the right, the last minute and each share. */
export function drawTokens(grid: Grid, scene: Scene, area: number[]) {
  const [x, y, w, h] = area;
  if (h < 2 || w < 16) return;
  const { g, cw, ch, palette: p } = grid;
  const actors = scene.actors;
  const graphWidth = w - 10;
  const columns = graphWidth * 2;
  const dots = h * 4;
  const at = (a: Actor, i: number) => columnTotal(a.session.series, i, columns);
  let peak = 1;
  for (let i = 0; i < columns; i++)
    peak = Math.max(
      peak,
      actors.reduce((sum, a) => sum + at(a, i), 0),
    );
  for (let i = 0; i < columns; i++) {
    let base = 0;
    const px = x * cw + (i * cw) / 2;
    for (const actor of actors) {
      const v = at(actor, i);
      if (!v) continue;
      const stops = sessionColors(grid, actor).stops;
      const from = Math.round((base / peak) * dots);
      const to = Math.round(((base + v) / peak) * dots);
      for (let j = from; j < to; j++) {
        g.fillStyle = paint(gradient(stops, 0.45 + (0.5 * j) / dots), 0.9);
        g.fillRect(px + 1, (y + h) * ch - ((j + 1) * ch) / 4 + 1, cw / 2 - 2, ch / 4 - 2);
      }
      base += v;
    }
  }
  const lx = x + graphWidth + 2;
  const sums = actors
    .map((a) => [a, a.session.series.slice(-6).reduce((s, v) => s + v, 0)] as const)
    .sort((a, b) => b[1] - a[1]);
  const total = sums.reduce((s, [, v]) => s + v, 0);
  grid.text(lx, y, tr('agentMonitor.perMinute', { value: formatCount(total) }), p.text);
  sums.slice(0, h - 1).forEach(([actor, v], i) => {
    const cx = grid.text(lx, y + 1 + i, String(actor.number), sessionColors(grid, actor).accent);
    grid.text(cx + 1, y + 1 + i, `${Math.round((v / Math.max(1, total)) * 100)}%`, p.dim);
  });
}

export function drawFooter(grid: Grid, scene: Scene, y: number) {
  const p = grid.palette;
  let cx = 1;
  for (const [key, label] of [
    ['↑↓', tr('agentMonitor.keySelect')],
    ['space', tr('agentMonitor.keyPause')],
    ['⇧F10', tr('agentMonitor.keyMenu')],
  ]) {
    cx = grid.text(cx, y, key, p.warning);
    cx = grid.text(cx + 1, y, label, p.dim) + 3;
  }
  const usage = scene.snapshot?.usage;
  if (usage && !usage.fiveHour && !usage.sevenDay)
    grid.text(cx, y, tr('agentMonitor.usageHint'), p.dim, grid.cols - cx - 1);
}

import { tr, type MessageKey } from '../../lib/i18n';
import { logRows } from './agentMessages';
import { conflictLines } from './conflicts';
import type { Span } from './crowd';
import { drawDetail, stateLabel } from './drawDetail';
import { drawEnded, drawEndedDetail } from './drawEnded';
import { drawMessageLog } from './drawMessages';
import { formatMemory, formatPercent } from './processUse';
import { machineColor, machineName, sessionColors, type Geometry } from './drawTop';
import { cacheHit, cellLength, clipCells, clockTime, formatCount, formatSpan } from './format';
import type { Grid } from './grid';
import type { LogKind, Scene } from './scene';

/** `drop` is the order a column leaves a narrowing table in, the first at 1; 0 never leaves. */
type Column = { key: string; title: MessageKey; width: number; drop: number };
const COLUMNS: Column[] = [
  { key: 'number', title: 'agentMonitor.colNumber', width: 3, drop: 0 },
  { key: 'host', title: 'agentMonitor.colHost', width: 9, drop: 3 },
  { key: 'session', title: 'agentMonitor.colSession', width: 16, drop: 0 },
  { key: 'state', title: 'agentMonitor.colState', width: 11, drop: 0 },
  // The context zone shows the same, so in a narrow table this goes before what only the table has.
  { key: 'context', title: 'agentMonitor.colContext', width: 18, drop: 4 },
  // What a session's processes use stays to the last, as the session's state does.
  { key: 'cpu', title: 'agentMonitor.colCpu', width: 6, drop: 5 },
  { key: 'memory', title: 'agentMonitor.colMemory', width: 7, drop: 5 },
  { key: 'age', title: 'agentMonitor.colAge', width: 6, drop: 1 },
  { key: 'cache', title: 'agentMonitor.colCache', width: 6, drop: 2 },
  { key: 'tools', title: 'agentMonitor.colTools', width: 6, drop: 2 },
  { key: 'errors', title: 'agentMonitor.colErrors', width: 5, drop: 3 },
  { key: 'subagents', title: 'agentMonitor.colSubagents', width: 5, drop: 1 },
  { key: 'tokens', title: 'agentMonitor.colTokens', width: 8, drop: 3 },
];
/** The session's name gives up to this many cells before a column that never leaves does. */
const NAME_MIN = 8;
/** Columns leave freely down to this order; from the next on, the name narrows first. */
const FREE_DROPS = 3;

/**
 * The columns that fit `width`, dropping the least needed first. A narrow table shortens the
 * session's name before it gives up the context, and the context before the processes' use.
 */
export function fitColumns(width: number): Column[] {
  const on = COLUMNS.map(() => true);
  let total = COLUMNS.reduce((sum, c) => sum + c.width, 0);
  const name = COLUMNS.find((c) => c.key === 'session')!;
  const slack = name.width - NAME_MIN;
  for (const level of [1, 2, 3, 4, 5])
    COLUMNS.forEach((c, i) => {
      if (total - (level > FREE_DROPS ? slack : 0) > width && c.drop === level && on[i]) {
        on[i] = false;
        total -= c.width;
      }
    });
  const cut = Math.min(slack, Math.max(0, total - width));
  return COLUMNS.filter((_, i) => on[i]).map((c) =>
    c === name ? { ...c, width: c.width - cut } : c,
  );
}

export function drawTable(
  grid: Grid,
  scene: Scene,
  span: Span,
  selected: number,
  area: number[],
  nowMs: number,
  geometry: Geometry,
) {
  const [x, y, w, h] = area;
  const p = grid.palette;
  const t = scene.clock;
  const machines = new Map((scene.snapshot?.machines ?? []).map((m) => [m.id, m]));
  // Narrower than the columns that never leave, the last ones are cut at the zone's edge.
  const columns = fitColumns(w).filter(
    (c, i, all) => all.slice(0, i + 1).reduce((sum, o) => sum + o.width, 0) <= w + 1,
  );
  let cx = x;
  for (const c of columns) {
    grid.text(cx, y, tr(c.title), p.dim, c.width - 1);
    cx += c.width;
  }
  geometry.table = { x0: x * grid.cw, x1: (x + w) * grid.cw, y0: (y + 1) * grid.ch, ...span };
  const rows = span.count;
  const numbers = new Map(scene.actors.map((a) => [a.session.key, a.number]));
  const conflicts = scene.snapshot?.conflicts ?? [];
  const conflicted = new Set(conflicts.flatMap((c) => c.sessions));
  scene.actors.slice(span.first, span.first + rows).forEach((actor, k) => {
    const chosen = span.first + k === selected;
    const ry = y + 1 + k;
    const s = actor.session;
    const colors = sessionColors(grid, actor);
    if (chosen) grid.band(x - 1, ry, w + 2, 1, p.selection);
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
          grid.text(cx, ry, clipCells(s.name, max), chosen ? p.title : p.text, max);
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
        case 'cpu': {
          const cpu = s.resources?.cpu ?? null;
          grid.text(cx, ry, formatPercent(cpu), cpu !== null && cpu >= 50 ? p.yellow : p.text);
          break;
        }
        case 'memory':
          grid.text(cx, ry, s.resources ? formatMemory(s.resources.memory) : '-', p.text);
          break;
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
  const endedSelected = selected - scene.actors.length;
  const below = drawEnded(
    grid,
    scene.ended,
    machines,
    columns,
    endedSelected,
    [x, y + 1 + rows, w, h - 1 - rows],
    nowMs,
    geometry,
  );
  const detail = [x, y + 2 + rows + below, w, h - 2 - rows - below];
  const ended = scene.ended[endedSelected];
  if (ended) return drawEndedDetail(grid, ended, detail, nowMs);
  const actor = scene.actors[selected];
  if (!actor) return;
  const lines = conflictLines(conflicts, actor.session.key, numbers);
  drawDetail(
    grid,
    actor,
    lines,
    detail,
    t,
    nowMs,
    scene.messages.of(actor.key),
    scene.use.of(actor.key),
  );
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
  const rows = logRows(scene.log, scene.messages.list(), h);
  const colors = p.sessions;
  rows.forEach((row, i) => {
    const ry = y + h - rows.length + i;
    if ('message' in row) return drawMessageLog(grid, scene, row.message, x, ry, w);
    const { line } = row;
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

export function drawFooter(grid: Grid, scene: Scene, y: number) {
  const p = grid.palette;
  let cx = 1;
  for (const [key, label] of [
    ['↑↓', tr('agentMonitor.keySelect')],
    ['space', tr('agentMonitor.keyPause')],
    ['⇧F10', tr('agentMonitor.keyMenu')],
  ]) {
    if (cx + cellLength(key) + 1 + cellLength(label) > grid.cols - 1) return;
    cx = grid.text(cx, y, key, p.warning);
    cx = grid.text(cx + 1, y, label, p.dim) + 3;
  }
  // The hint is the status line setup's, which only Claude Code has.
  const usage = scene.snapshot?.usage;
  const claude = scene.actors.some((a) => a.session.program === 'claude');
  if (claude && usage && !usage.fiveHour && !usage.sevenDay)
    grid.text(cx, y, tr('agentMonitor.usageHint'), p.dim, grid.cols - cx - 1);
}

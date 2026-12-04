import { tr, type MessageKey } from '../../lib/i18n';
import { cellLength, clipCells } from './format';
import { sessionColors } from './drawTop';
import type { Grid } from './grid';
import { busy, poseOf, toolPoseOf, type LogLine, type Pose, type Scene } from './scene';

/** The span the timeline shows, in milliseconds. */
export const TIMELINE_MS = 10 * 60_000;
const LABEL = 14;

/** What a mark on the timeline stands for. */
export type Mark = Pose | 'prompt' | 'error' | 'compact' | 'subagent' | 'waiting';

export function markOf(line: LogLine): Mark | null {
  switch (line.kind) {
    case 'tool':
      return toolPoseOf(line.name ?? '');
    case 'toolError':
      return 'error';
    case 'prompt':
      return 'prompt';
    case 'compact':
      return 'compact';
    case 'subagentStart':
      return 'subagent';
    case 'waiting':
      return 'waiting';
    default:
      return null;
  }
}

/** Where a moment falls on a track `width` long, 0 at the left end; null when it is off the track. */
export function trackX(at: number, nowMs: number, width: number) {
  const age = nowMs - at;
  if (age < 0 || age > TIMELINE_MS) return null;
  return (1 - age / TIMELINE_MS) * width;
}

const LEGEND: [Mark, MessageKey][] = [
  ['bash', 'agentMonitor.poseBash'],
  ['read', 'agentMonitor.poseRead'],
  ['edit', 'agentMonitor.poseEdit'],
  ['web', 'agentMonitor.poseWeb'],
  ['think', 'agentMonitor.poseThink'],
  ['error', 'agentMonitor.logToolError'],
];

/** The rows the timeline wants for `sessions`: one each, at most six, and the axis. */
export const timelineRows = (sessions: number) => (sessions ? Math.min(6, sessions) + 1 : 0);

/**
 * The last ten minutes of every session as a track of tool marks drifting left, a bar for the
 * work under way, and an axis with the legend.
 */
export function drawTimeline(grid: Grid, scene: Scene, area: number[], nowMs: number) {
  const [x, y, w, h] = area;
  const { g, cw, ch, palette: p } = grid;
  const color: Record<Mark, string> = {
    bash: p.yellow,
    read: p.blue,
    edit: p.green,
    web: p.cyan,
    tool: p.magenta,
    think: p.magenta,
    subagent: p.magenta,
    prompt: p.title,
    error: p.error,
    compact: p.warning,
    waiting: p.yellow,
    wait: p.yellow,
    idle: p.dim,
    sleep: p.dim,
  };
  const tx = (x + LABEL) * cw;
  const width = (w - LABEL) * cw;
  const shown = scene.actors.slice(0, Math.max(0, h - 1));
  const rowOf = new Map(shown.map((a, k) => [a.number, k]));
  // Faint ticks every minute, so the drift reads as time.
  g.fillStyle = p.faint;
  for (let m = 0; m <= 10; m++) {
    const px = Math.round(tx + (m / 10) * width);
    for (let k = 0; k < shown.length; k++) g.fillRect(px, (y + k) * ch + ch * 0.45, 1, 2);
  }
  shown.forEach((actor, k) => {
    const ry = y + k;
    const cx = grid.text(x, ry, String(actor.number), sessionColors(grid, actor).accent);
    grid.text(cx + 1, ry, clipCells(actor.session.name, LABEL - 4), p.text, LABEL - 3);
    const pose = poseOf(actor.session, nowMs);
    const since = actor.session.stateSince;
    if (busy(pose) && since !== null) {
      const from = trackX(Math.max(since, nowMs - TIMELINE_MS), nowMs, width) ?? 0;
      g.fillStyle = color[pose];
      g.globalAlpha = 0.35 + 0.15 * Math.sin(scene.clock * 5);
      g.fillRect(tx + from, ry * ch + ch * 0.42, width - from, 3);
      g.globalAlpha = 1;
    }
  });
  for (const line of scene.log) {
    const k = rowOf.get(line.number);
    const mark = markOf(line);
    if (k === undefined || !mark) continue;
    const at = trackX(line.at, nowMs, width);
    if (at === null) continue;
    const tall = mark === 'prompt' || mark === 'compact' || mark === 'error';
    g.fillStyle = color[mark];
    g.fillRect(
      Math.round(tx + at) - 1,
      (y + k) * ch + (tall ? ch * 0.12 : ch * 0.25),
      tall ? 2 : Math.max(2, cw * 0.4),
      tall ? ch * 0.76 : ch * 0.5,
    );
  }
  const axis = y + h - 1;
  const left = x + LABEL;
  grid.text(left, axis, tr('agentMonitor.timelineAgo', { minutes: 10 }), p.dim);
  grid.text(
    left + Math.round((w - LABEL) / 2) - 2,
    axis,
    tr('agentMonitor.timelineAgo', { minutes: 5 }),
    p.dim,
  );
  const now = tr('agentMonitor.timelineNow');
  grid.text(x + w - cellLength(now), axis, now, p.dim);
  // The legend sits in the box's top edge, at the right, over the line.
  const items = LEGEND.map(([mark, key]) => [mark, tr(key)] as const);
  const length = items.reduce((n, [, label]) => n + 2 + cellLength(label), 0);
  let lx = x + w - length;
  if (lx < left + 12) return;
  g.fillStyle = p.background;
  g.fillRect((lx - 1) * cw, (y - 1) * ch + 2, (length + 1) * cw, ch - 4);
  for (const [mark, label] of items) {
    lx = grid.text(lx, y - 1, '■', color[mark]);
    lx = grid.text(lx, y - 1, label, p.dim) + 1;
  }
}

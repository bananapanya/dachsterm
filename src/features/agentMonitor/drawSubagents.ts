import { tr } from '../../lib/i18n';
import type { Rgb } from '../../themes/adapters/agentMonitor';
import { cellLength, formatCount, formatSpan, modelLabel } from './format';
import type { Grid } from './grid';
import { drawPipe } from './pipe';
import { toolPoseOf, type SubActor } from './scene';
import { poseLabel } from './drawTop';
import type { SubagentView } from './types';

/** How long the subagent has run, or ran, in seconds; null before its first record. */
export function subagentSpan(sub: SubagentView, nowMs: number) {
  if (sub.startedAt === null) return null;
  const end = sub.finished ? (sub.lastActivity ?? sub.startedAt) : nowMs;
  return Math.max(0, (end - sub.startedAt) / 1000);
}

/** The state mark: done, failing, or blinking while it runs. */
export function subagentMark(sub: SubagentView, t: number) {
  return sub.finished ? '✓' : sub.errors ? '!' : Math.floor(t * 2) % 2 ? '●' : '○';
}

/** The context it holds and how long it has run, as `216.0k · 8m`; empty before either is known. */
export function subagentFacts(sub: SubagentView, nowMs: number) {
  const span = subagentSpan(sub, nowMs);
  return [
    sub.contextUsed ? formatCount(sub.contextUsed) : '',
    span === null ? '' : formatSpan(span),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** What a running subagent does now: its tool and what the tool works on, or thinking. */
export function subagentDoing(sub: SubagentView): { pose: string; text: string } {
  const activity = sub.activity;
  if (activity.kind === 'tool')
    return {
      pose: tr(poseLabel[toolPoseOf(activity.name)]),
      text: [activity.name, activity.target].filter(Boolean).join(' '),
    };
  return { pose: tr(poseLabel.think), text: '' };
}

/**
 * The selected session's subagents, as a list of agents at work: a line each with its state,
 * type, task, model, time, tools and context, and under a running one what it does now, when
 * there are rows for that. Returns the row after the list.
 */
export function drawSubagents(
  grid: Grid,
  subs: readonly SubagentView[],
  x: number,
  y: number,
  w: number,
  end: number,
  t: number,
  nowMs: number,
) {
  const p = grid.palette;
  const running = subs.filter((s) => !s.finished).length;
  // A second row under each running subagent only when every one of them fits.
  const second = end - y >= subs.length + running;
  for (const [k, sub] of subs.entries()) {
    if (y >= end) break;
    // The last row tells how many more there are when they do not fit.
    if (y === end - 1 && k < subs.length - 1) {
      grid.text(x, y, `└ +${subs.length - k}`, p.dim);
      return y + 1;
    }
    const last = k === subs.length - 1;
    const indent = '  '.repeat(Math.max(0, sub.depth - 1));
    let cx = grid.text(x, y, `${indent}${last ? '└ ' : '├ '}`, p.dim);
    const mark = subagentMark(sub, t);
    cx = grid.text(cx, y, mark, sub.finished ? p.dim : sub.errors ? p.warning : p.magenta) + 1;
    // The type in a column of its own, cut short so the task never runs into it.
    grid.text(cx, y, sub.agentType ?? '?', sub.finished ? p.dim : p.magenta, 10);
    cx += 11;
    const span = subagentSpan(sub, nowMs);
    const facts = [
      modelLabel(sub.model, sub.effort),
      span === null ? '' : formatSpan(span),
      tr('agentMonitor.subagentTools', { count: sub.tools }),
      // A finished subagent's transcript may not have been read: no context to tell then.
      sub.contextUsed ? formatCount(sub.contextUsed) : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const fx = x + w - cellLength(facts);
    grid.text(
      cx,
      y,
      sub.description ?? '',
      sub.finished ? p.dim : p.text,
      Math.max(0, fx - cx - 2),
    );
    grid.text(fx, y, facts, sub.errors ? p.error : p.dim);
    y++;
    if (!second || sub.finished || y >= end) continue;
    const doing = subagentDoing(sub);
    const rail = `${indent}${last ? '  ' : '│ '}  › `;
    cx = grid.text(x, y, rail, p.dim);
    cx = grid.text(cx, y, doing.pose, p.cyan) + 1;
    grid.text(cx, y, doing.text, p.text, Math.max(0, x + w - cx));
    y++;
  }
  return y;
}

/**
 * Rows each subagent can take, most first: a pipe two rows high or one, its facts and task in the
 * row under it, and a blank row before the next.
 */
const PIPE_LAYOUTS: { height: 1 | 2; gap: number }[] = [
  { height: 2, gap: 1 },
  { height: 2, gap: 0 },
  { height: 1, gap: 1 },
  { height: 1, gap: 0 },
];

/**
 * A session's subagents beside its tank in the context zone, bottom up, each as the tank's own
 * label sits under it: a pipe across the width whose liquid reaches as far as the context it
 * holds, and under it the state, the context and time, and the task. A bracket joins the pipes;
 * the top one counts the rest when they do not all fit. Returns the first row it drew in.
 */
export function drawSubagentPipes(
  grid: Grid,
  subs: readonly SubActor[],
  stops: readonly Rgb[],
  area: readonly [number, number, number, number],
  t: number,
  nowMs: number,
) {
  const [x, y, w, h] = area;
  const p = grid.palette;
  if (!subs.length || w < 4 || h < 2) return y + h;
  const layout =
    PIPE_LAYOUTS.find((l) => subs.length * (l.height + 1 + l.gap) - l.gap <= h) ??
    PIPE_LAYOUTS[PIPE_LAYOUTS.length - 1];
  const { height, gap } = layout;
  const unit = height + 1 + gap;
  const fit = Math.min(subs.length, Math.floor((h + gap) / unit));
  if (!fit) return y + h;
  // Pipe k's first row, counted up from the bottom of the area.
  const rowOf = (k: number) => y + h - 1 - height - k * unit;
  // A bracket from the bottom pipe to the top one, a branch at each.
  for (let ry = rowOf(fit - 1); ry < rowOf(0); ry++)
    if ((rowOf(0) - ry) % unit) grid.text(x, ry, '│', p.dim);
  subs.slice(0, fit).forEach((sub, k) => {
    const ry = rowOf(k);
    const last = k === fit - 1;
    grid.text(x, ry, fit === 1 ? '─' : k === 0 ? '└' : last ? '┌' : '├', p.dim);
    if (last && fit < subs.length) {
      grid.text(x + 2, ry, `+${subs.length - k}`, p.dim);
      return;
    }
    const done = sub.doneAt !== null;
    const view = sub.view;
    drawPipe(
      grid,
      {
        share: sub.level,
        running: !done && !view.finished,
        done,
        phase: sub.phase,
        seed: 11 + k * 17,
        stops,
      },
      x + 1,
      ry,
      w - 1,
      height,
      t,
    );
    const ly = ry + height;
    const markColor = done ? p.dim : view.errors ? p.warning : p.magenta;
    let cx = grid.text(x + 1, ly, subagentMark(view, t), markColor);
    cx = grid.text(
      cx + 1,
      ly,
      subagentFacts(view, nowMs),
      done ? p.dim : p.text,
      Math.max(0, x + w - cx - 1),
    );
    const task = view.description ?? view.agentType ?? '';
    grid.text(cx + 2, ly, task, p.dim, Math.max(0, x + w - cx - 2));
  });
  return rowOf(fit - 1);
}

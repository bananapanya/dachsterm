import { tr } from '../../lib/i18n';
import { cellLength, formatCount, formatSpan, modelLabel } from './format';
import type { Grid } from './grid';
import { toolPoseOf } from './scene';
import { poseLabel } from './drawTop';
import type { SubagentView } from './types';

/** How long the subagent has run, or ran, in seconds; null before its first record. */
export function subagentSpan(sub: SubagentView, nowMs: number) {
  if (sub.startedAt === null) return null;
  const end = sub.finished ? (sub.lastActivity ?? sub.startedAt) : nowMs;
  return Math.max(0, (end - sub.startedAt) / 1000);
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
    const mark = sub.finished ? '✓' : sub.errors ? '!' : Math.floor(t * 2) % 2 ? '●' : '○';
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

import { tr } from '../../lib/i18n';
import { poseLabel } from './drawTop';
import { formatCount, formatSpan } from './format';
import type { Grid } from './grid';
import { poseOf, type Actor } from './scene';
import type { Warning } from './types';

/** The state column: a waiting session counts its wait and turns the warning color after a minute. */
export function stateLabel(grid: Grid, actor: Actor, t: number, nowMs: number): [string, string] {
  const p = grid.palette;
  if (actor.compactUntil > t) return [tr(poseLabel.compact), p.warning];
  const pose = poseOf(actor.session, nowMs);
  if (pose === 'wait') {
    const since = actor.session.stateSince;
    const seconds = since === null ? 0 : (nowMs - since) / 1000;
    const long = seconds > 60;
    return [
      `${tr(poseLabel.wait)} ${formatSpan(seconds)}${long ? ' !' : ''}`,
      long && Math.floor(t * 3) % 2 ? p.warning : p.yellow,
    ];
  }
  const color = pose === 'think' ? p.magenta : pose === 'idle' || pose === 'sleep' ? p.dim : p.cyan;
  return [tr(poseLabel[pose]), color];
}

export function warningText(warning: Warning, nowMs: number) {
  switch (warning.kind) {
    case 'longWait':
      return tr('agentMonitor.warnLongWait', { span: formatSpan(warning.seconds) });
    case 'contextHigh':
      return tr('agentMonitor.warnContextHigh', { percent: Math.round(warning.percent) });
    case 'stalled':
      return tr('agentMonitor.warnStalled', { span: formatSpan(warning.seconds) });
    case 'repeatedFailure':
      return tr('agentMonitor.warnRepeatedFailure', { target: warning.target });
    case 'repeatedEdit':
      return tr('agentMonitor.warnRepeatedEdit', { count: warning.count, path: warning.path });
    case 'rateLimited':
      return tr('agentMonitor.warnRateLimited', {
        span: formatSpan((warning.until - nowMs) / 1000),
      });
  }
}

/** The selected session under the table: what it does now, what it was asked, and its subagents. */
export function drawDetail(
  grid: Grid,
  actor: Actor,
  conflicts: readonly string[],
  area: number[],
  t: number,
  nowMs: number,
) {
  const [x, y0, w, h] = area;
  const p = grid.palette;
  const s = actor.session;
  const end = y0 + h;
  let y = y0;
  if (y >= end) return;
  grid.band(x, y, w, 1, p.background);
  grid.g.fillStyle = p.faint;
  grid.g.fillRect(x * grid.cw, y * grid.ch + grid.ch / 2, w * grid.cw, 1);
  let cx = grid.text(x + 1, y, ` ${actor.number} ${s.name} `, p.title);
  if (s.title && s.title !== s.name) grid.text(cx + 1, y, s.title, p.dim, w - (cx - x) - 2);
  y++;
  const line = (label: string, value: string, color = p.text) => {
    if (y >= end || !value) return;
    const vx = grid.text(x, y, label, p.dim) + 1;
    grid.text(vx, y, value, color, w - (vx - x));
    y++;
  };
  if (y < end) {
    const [label, color] = stateLabel(grid, actor, t, nowMs);
    cx = grid.text(grid.text(x, y, '› ', p.dim), y, label, color);
    const activity = s.activity;
    const doing =
      s.state === 'waiting'
        ? (s.waitingFor ?? '')
        : activity.kind === 'tool'
          ? [activity.name, activity.target].filter(Boolean).join(' ')
          : '';
    grid.text(cx + 1, y, doing, p.text, w - (cx - x) - 1);
    y++;
  }
  line(tr('agentMonitor.detailPrompt'), s.lastPrompt ?? '');
  const model = (s.model ?? '').replace(/^claude-/, '');
  const facts = [model, s.gitBranch && `⎇ ${s.gitBranch}`, s.cwd].filter(Boolean).join('  ');
  line(tr('agentMonitor.detailModel'), facts, p.dim);
  const notes = [
    s.partial ? tr('agentMonitor.partial') : '',
    s.context.windowKnown ? '' : `~ ${tr('agentMonitor.estimated')}`,
  ].filter(Boolean);
  for (const warning of s.warnings) line('!', warningText(warning, nowMs), p.warning);
  for (const conflict of conflicts) line('⇄', conflict, p.warning);
  for (const sub of s.subagents) {
    if (y >= end) break;
    const last = sub === s.subagents[s.subagents.length - 1];
    let sx = grid.text(
      x,
      y,
      `${'  '.repeat(Math.max(0, sub.depth - 1))}${last ? '└ ' : '├ '}`,
      p.dim,
    );
    sx = grid.text(sx, y, (sub.agentType ?? '?').padEnd(10), sub.finished ? p.dim : p.magenta, 11);
    grid.text(
      sx,
      y,
      sub.description ?? '',
      sub.finished ? p.dim : p.text,
      Math.max(0, w - (sx - x) - 14),
    );
    const stats = `${sub.tools} · ${formatCount(sub.contextUsed)}`;
    grid.text(x + w - 12, y, stats, sub.errors ? p.error : p.dim, 12);
    y++;
  }
  if (notes.length && y < end) grid.text(x, y, notes.join(' · '), p.dim, w);
}

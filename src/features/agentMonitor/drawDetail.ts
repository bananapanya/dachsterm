import { tr } from '../../lib/i18n';
import { poseLabel } from './drawTop';
import type { FedMessage } from './agentMessages';
import { drawMessageList } from './drawMessages';
import { drawSubagents } from './drawSubagents';
import { formatSpan, modelLabel, programName } from './format';
import { blocks, formatMemory, formatPercent } from './processUse';
import type { Grid } from './grid';
import { poseOf, type Actor } from './scene';
import type { Warning } from './types';

/** Rows the detail keeps for the latest messages when its subagents would take them. */
const MESSAGE_ROWS = 3;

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

/** The selected session under the table: what it does now, its warnings and subagents, what it was asked. */
export function drawDetail(
  grid: Grid,
  actor: Actor,
  conflicts: readonly string[],
  area: number[],
  t: number,
  nowMs: number,
  messages: readonly FedMessage[] = [],
  cpu: readonly (number | null)[] = [],
) {
  const [x, y0, w, h] = area;
  const p = grid.palette;
  const s = actor.session;
  const end = y0 + h;
  let y = y0;
  if (y >= end) return;
  grid.erase(x, y, w, 1);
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
  const used = s.resources;
  if (used && y < end) {
    let ux = grid.text(x, y, tr('agentMonitor.detailUse'), p.dim) + 1;
    ux = grid.text(ux, y, `CPU ${formatPercent(used.cpu)}`, p.text) + 1;
    ux = grid.text(ux, y, blocks(cpu, 16), p.cyan) + 2;
    const rest = tr('agentMonitor.detailUseRest', {
      memory: formatMemory(used.memory),
      count: used.processes,
    });
    grid.text(ux, y, rest, p.text, w - (ux - x));
    y++;
  }
  for (const warning of s.warnings) line('!', warningText(warning, nowMs), p.warning);
  for (const conflict of conflicts) line('⇄', conflict, p.warning);
  // The subagents first, a row each at least; the prompt, the model and a few messages keep the
  // rows after them when the subagents' second rows would take those.
  const after = (s.lastPrompt ? 1 : 0) + 1 + Math.min(MESSAGE_ROWS, messages.length);
  const subsEnd = Math.min(end, Math.max(y + s.subagents.length, end - after));
  y = drawSubagents(grid, s.subagents, x, y, w, subsEnd, t, nowMs);
  line(tr('agentMonitor.detailPrompt'), s.lastPrompt ?? '');
  const model = modelLabel(s.model, s.effort);
  const facts = [programName(s.program), model, s.gitBranch && `⎇ ${s.gitBranch}`, s.cwd]
    .filter(Boolean)
    .join('  ');
  line(tr('agentMonitor.detailModel'), facts, p.dim);
  y = drawMessageList(grid, messages, x, y, w, end);
  const notes = [
    s.partial ? tr('agentMonitor.partial') : '',
    s.context.windowKnown ? '' : `~ ${tr('agentMonitor.estimated')}`,
  ].filter(Boolean);
  if (notes.length && y < end) grid.text(x, y, notes.join(' · '), p.dim, w);
}

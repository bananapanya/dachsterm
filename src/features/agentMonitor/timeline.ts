import { tr, type MessageKey } from '../../lib/i18n';
import { paint, toRgb, type Rgb } from '../../themes/adapters/agentMonitor';
import { dotGrid } from './dots';
import { sessionColors } from './drawTop';
import { cellLength, formatSpan } from './format';
import type { Grid } from './grid';
import { busy, poseOf, type Actor, type Scene } from './scene';
import { inTurnAt, kindOf, sampleAt, streamOf, type Call, type Kind } from './stream';
import { hash } from './tank';

/** Dots a second the stream flows left: a cell is half a second. */
const PACE = 4;
/** The most sessions the stream shows, the most recently active ones. */
const SHOWN = 4;

const label: Record<Kind, MessageKey> = {
  read: 'agentMonitor.poseRead',
  edit: 'agentMonitor.poseEdit',
  bash: 'agentMonitor.poseBash',
  web: 'agentMonitor.poseWeb',
  agent: 'agentMonitor.logSubagentStart',
  tool: 'agentMonitor.poseTool',
};
const LEGEND: (Kind | 'error')[] = ['bash', 'read', 'edit', 'web', 'agent', 'error'];

/** The rows the stream wants: per shown session a line of text and `waveRows` of waves. */
export const timelineRows = (sessions: number, waveRows: number) =>
  Math.min(SHOWN, sessions) * (1 + waveRows);

/** The sessions to show: the most recently active few, in their own order. */
export function shownActors(actors: readonly Actor[]) {
  const recent = (a: Actor) => a.session.lastActivity ?? a.session.stateSince ?? 0;
  const picked = new Set([...actors].sort((a, b) => recent(b) - recent(a)).slice(0, SHOWN));
  return actors.filter((a) => picked.has(a));
}

/**
 * Every shown session as a line saying what it does now, and under it its tool calls as waves
 * flowing left to now at the right end (see `stream.ts`). Prompts cross the waves as bright
 * lines, waiting as dim ones; a new call lights the right end.
 */
export function drawTimeline(
  grid: Grid,
  scene: Scene,
  area: number[],
  nowMs: number,
  waveRows: number,
) {
  const [x, y, w] = area;
  const p = grid.palette;
  const t = scene.clock;
  const color: Record<Kind | 'error', string> = {
    bash: p.yellow,
    read: p.blue,
    edit: p.green,
    web: p.cyan,
    agent: p.magenta,
    tool: p.dim,
    error: p.error,
  };
  const rgb = Object.fromEntries(Object.entries(color).map(([k, c]) => [k, toRgb(c)])) as Record<
    Kind | 'error',
    Rgb
  >;
  const fg = p.foreground;
  const now = nowMs / 1000;
  const nameWidth = Math.max(8, Math.min(18, Math.floor(w / 4)));
  const pw = (w - 1) * 2;
  const ph = waveRows * 4;
  const mid = (ph - 1) / 2;
  const amp = mid - 0.2;
  const frame = Math.floor(t * 20);

  shownActors(scene.actors).forEach((actor, k) => {
    const ry = y + k * (1 + waveRows);
    const session = actor.session;
    const lines = scene.log.filter((l) => l.number === actor.number);
    const stream = streamOf(lines, session);
    const pose = poseOf(session, nowMs);
    const active = busy(pose);
    const activity = session.activity;

    // The line: a dot, the session, what it does and for how long.
    const accent = sessionColors(grid, actor).accent;
    const pulse = 0.6 + 0.4 * Math.sin(t * 3);
    grid.text(x, ry, '●', active ? p.title : p.faint);
    const nx = grid.text(x + 2, ry, String(actor.number), accent);
    grid.text(nx + 1, ry, session.name, active ? p.title : p.dim, x + 2 + nameWidth - nx - 1);
    let kind: string;
    let what: string | null = null;
    let tint: string;
    if (activity.kind === 'tool' && active) {
      const k2 = kindOf(activity.name);
      kind = tr(label[k2]);
      what = activity.target ?? activity.name;
      tint = color[k2];
    } else if (active) {
      kind = tr('agentMonitor.poseThink') + '.'.repeat(1 + (Math.floor(t * 1.5) % 3));
      tint = paint(toRgb(p.magenta), pulse);
    } else {
      kind = tr(
        pose === 'wait'
          ? 'agentMonitor.poseWait'
          : pose === 'sleep'
            ? 'agentMonitor.poseSleep'
            : 'agentMonitor.poseIdle',
      );
      tint = pose === 'wait' ? p.yellow : p.dim;
      const last = [...lines].reverse().find((l) => l.kind === 'tool');
      if (last) what = [last.name, last.text].filter(Boolean).join(' ');
    }
    const since = active ? session.stateSince : session.lastActivity;
    const right =
      since === null
        ? ''
        : active
          ? formatSpan((nowMs - since) / 1000)
          : tr('agentMonitor.streamAgo', { span: formatSpan((nowMs - since) / 1000) });
    let rx = x + w - cellLength(right);
    grid.text(rx, ry, right, active ? p.title : p.dim);
    const subs = [...actor.subs.values()].filter((s) => s.doneAt === null).length;
    if (subs) {
      const tag = `↳${subs}`;
      rx -= cellLength(tag) + 1;
      grid.text(rx, ry, tag, color.agent);
    }
    const kx = grid.text(x + 2 + nameWidth + 1, ry, kind, tint);
    if (what && rx - kx - 2 > 2) grid.text(kx + 1, ry, what, active ? p.text : p.dim, rx - kx - 2);

    // The waves, flowing left; the right end is now.
    const dots = dotGrid(grid, x, ry + 1);
    const start = now - pw / PACE;
    const calls = stream.calls.filter((c) => c.end === null || c.end > start - 6);
    let previous: number | null = null;
    for (let i = 0; i < pw; i++) {
      const ts = now - (pw - 1 - i) / PACE;
      const s = sampleAt(calls, ts, t);
      let value = s.value;
      let strength = s.strength;
      let tone: Rgb = s.failed ? rgb.error : s.kind ? rgb[s.kind] : fg;
      if (strength < 0.05 && inTurnAt(stream.turns, ts)) {
        // Thinking between calls: a slow breath, swelling and easing.
        const breath = 0.3 + 0.12 * Math.sin(Math.PI * 2 * 0.05 * (ts % 1000));
        value = breath * Math.sin(Math.PI * 2 * 0.22 * (ts % 1000));
        strength = 0.3;
        tone = rgb.agent;
      }
      // Older is fainter.
      const fade = 0.5 + 0.5 * Math.pow(i / pw, 1.2);
      if (s.subStrength >= 0.05) {
        const sy = Math.round(mid - s.subValue * amp * 0.55);
        dots.dot(i, sy, paint(rgb.agent, (0.34 + 0.2 * s.subStrength) * fade));
        if (strength < 0.05) {
          previous = null;
          continue;
        }
      }
      if (strength < 0.05) {
        // Calm: a dotted waterline drifting by.
        if ((i + Math.floor(t * 3)) % 3 === 0) dots.dot(i, Math.round(mid), p.faint);
        previous = null;
        continue;
      }
      const bright = (0.62 + 0.38 * strength) * fade;
      let main = paint(tone, bright);
      if (s.live) {
        const head = Math.max(0, 1 - (pw - 1 - i) / 16);
        if (head > 0)
          main = paint(tone, Math.min(1, bright + head * (0.45 + 0.3 * hash(frame, i, 5))));
      }
      const yi = Math.round(mid - value * amp);
      // Joined to the dot before, so steep slopes stay one line.
      const [a, b] =
        previous !== null && Math.abs(previous - yi) > 1
          ? [Math.min(previous, yi), Math.max(previous, yi)]
          : [yi, yi];
      for (let j = a; j <= b; j++) dots.dot(i, j, main);
      if (ph >= 12) dots.dot(i, value >= 0 ? yi + 1 : yi - 1, paint(tone, bright * 0.7));
      previous = yi;
      // Echoes: a weaker flipped wave and a fainter half wave, twisting like strands of light.
      if (ph >= 8) {
        dots.dot(i, Math.round(mid + value * amp * 0.62), paint(tone, bright * 0.55));
        if (i % 2 === 0)
          dots.dot(i, Math.round(mid - value * amp * 0.32), paint(tone, bright * 0.3));
      }
    }
    for (const mark of stream.marks) {
      const i = Math.round(pw - 1 - (now - mark.at) * PACE);
      if (i < 0 || i >= pw) continue;
      for (let j = 0; j < ph; j++)
        if (mark.prompt || j % 2 === 0) dots.dot(i, j, mark.prompt ? p.title : p.faint);
    }

    // Now, at the right end: a new call spreads a ring, otherwise a dot.
    const ey = ry + 1 + Math.floor((waveRows - 1) / 2);
    let fresh: Call | null = null;
    for (const c of calls) if (!c.sub && c.start <= now && now - c.start < 0.7) fresh = c;
    if (fresh) {
      const age = now - fresh.start;
      const glyph = age < 0.2 ? '◉' : age < 0.45 ? '◎' : '○';
      grid.text(x + w - 1, ey, glyph, paint(rgb[fresh.kind], 1 - age * 0.8));
    } else grid.text(x + w - 1, ey, active ? '●' : '·', active ? paint(fg, pulse) : p.faint);
  });

  // The legend sits in the box's top edge, at the right, over the line.
  const { g, cw, ch } = grid;
  const items = LEGEND.map(
    (k) => [k, tr(k === 'error' ? 'agentMonitor.logToolError' : label[k])] as const,
  );
  const length = items.reduce((n, [, l]) => n + 2 + cellLength(l), 0);
  let lx = x + w - length;
  if (lx < x + 12) return;
  g.fillStyle = p.background;
  g.fillRect((lx - 1) * cw, (y - 1) * ch + 2, (length + 1) * cw, ch - 4);
  for (const [k, l] of items) {
    lx = grid.text(lx, y - 1, '■', color[k]);
    lx = grid.text(lx, y - 1, l, p.dim) + 1;
  }
}

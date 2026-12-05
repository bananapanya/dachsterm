import { tr, type MessageKey } from '../../lib/i18n';
import { cellLength, centerWithin, clipCells, clockTime, formatCount, formatSpan } from './format';
import type { Grid } from './grid';
import { drawCharacter, drawMini, headroom, MINI_SCALE, personalityOf } from './character';
import { busy, poseOf, type Actor, type Pose, type Scene } from './scene';
import { MINI_HEAD } from './hats';
import { Odometer } from './odometer';
import { glowOf } from './embers';
import { drawTank } from './tank';
import { drawSky, weatherOf } from './sky';
import { clashesOf, drawSpark, glaresOf } from './spark';
import { runOutAt, usageAge } from './usage';
import type { LimitWindow, MachineView } from './types';

/** The widest a session's tank grows, in cells. */
const TANK_MAX = 14;

export const poseLabel: Record<Pose | 'compact', MessageKey> = {
  think: 'agentMonitor.poseThink',
  bash: 'agentMonitor.poseBash',
  read: 'agentMonitor.poseRead',
  edit: 'agentMonitor.poseEdit',
  web: 'agentMonitor.poseWeb',
  tool: 'agentMonitor.poseTool',
  wait: 'agentMonitor.poseWait',
  idle: 'agentMonitor.poseIdle',
  sleep: 'agentMonitor.poseSleep',
  compact: 'agentMonitor.poseCompact',
};

export const sessionColors = (grid: Grid, actor: Actor) =>
  grid.palette.sessions[(actor.number - 1) % grid.palette.sessions.length];

export function machineName(machine: MachineView | undefined) {
  if (!machine) return '';
  return machine.kind === 'local'
    ? tr('agentMonitor.thisPc')
    : machine.label || machine.kind.toUpperCase();
}

export function machineColor(grid: Grid, machine: MachineView | undefined) {
  const p = grid.palette;
  if (machine?.error) return p.error;
  return machine?.kind === 'wsl' ? p.green : machine?.kind === 'ssh' ? p.yellow : p.blue;
}

type UsageParts =
  | { label: string; percent: string; reset: string; pace: string }
  | { label: string; unknown: string };

/** `runOut` is when the limit would be used up at the current pace, an estimate. */
function usageParts(
  label: string,
  limit: LimitWindow | null,
  nowMs: number,
  runOut: number | null = null,
): UsageParts {
  if (!limit) return { label, unknown: tr('agentMonitor.usageUnknown') };
  const reset =
    limit.resetsAt === null
      ? ''
      : tr('agentMonitor.resetIn', { span: formatSpan((limit.resetsAt - nowMs) / 1000) });
  const pace =
    runOut === null ? '' : tr('agentMonitor.runOutAt', { time: clockTime(runOut).slice(0, 5) });
  return { label, percent: `${Math.round(limit.usedPercentage)}%`, reset, pace };
}

/** Cells `usage` takes, with its separator. */
const usageWidth = (u: UsageParts) =>
  3 +
  cellLength(u.label) +
  1 +
  ('unknown' in u
    ? cellLength(u.unknown)
    : 11 +
      cellLength(u.percent) +
      (u.reset ? 1 + cellLength(u.reset) : 0) +
      (u.pace ? 1 + cellLength(u.pace) : 0)) +
  2;

function usage(grid: Grid, x: number, u: UsageParts, value: number, stops: number) {
  const p = grid.palette;
  let cx = grid.text(grid.text(x, 0, '│', p.line) + 2, 0, `${u.label} `, p.dim);
  if ('unknown' in u) return grid.text(cx, 0, u.unknown, p.dim) + 2;
  grid.gauge(cx, 0, 10, value, p.sessions[stops].stops);
  cx = grid.text(cx + 11, 0, u.percent, value > 0.8 ? p.warning : p.text);
  if (u.reset) cx = grid.text(cx + 1, 0, u.reset, p.dim);
  if (u.pace) cx = grid.text(cx + 1, 0, u.pace, p.warning);
  return cx + 2;
}

/**
 * The top line: machines and their session counts, the account's usage limits, output tokens and
 * the clock. What does not fit before the clock is left out, from the right.
 */
const odometers = new WeakMap<Scene, Odometer>();

export function drawHeader(grid: Grid, scene: Scene, nowMs: number, dt: number, paused: boolean) {
  const p = grid.palette;
  const snapshot = scene.snapshot;
  const clock = clockTime(nowMs);
  const word = tr('agentMonitor.paused');
  const end = grid.cols - cellLength(clock) - 3 - (paused ? cellLength(word) + 2 : 0);
  let cx = grid.text(1, 0, tr('agentMonitor.brand'), p.character);
  cx = grid.text(cx + 2, 0, '│', p.line) + 2;
  for (const machine of snapshot?.machines ?? []) {
    const count = scene.actors.filter((a) => a.session.machine === machine.id).length;
    if (!count && !machine.error && machine.kind !== 'local') continue;
    const name = clipCells(machineName(machine), 16);
    const mark = machine.error ? '!' : String(count);
    if (cx + cellLength(name) + 1 + cellLength(mark) > end) break;
    cx = grid.text(cx, 0, name, machineColor(grid, machine));
    cx = grid.text(cx + 1, 0, mark, machine.error ? p.error : p.text) + 2;
  }
  const limits = snapshot?.usage;
  const windows: [UsageParts, number, number][] = [
    [
      usageParts(
        tr('agentMonitor.usageFiveHour'),
        limits?.fiveHour ?? null,
        nowMs,
        runOutAt(scene.usage, limits?.fiveHour?.resetsAt ?? null),
      ),
      limits?.fiveHour?.usedPercentage ?? 0,
      4,
    ],
    [
      usageParts(tr('agentMonitor.usageSevenDay'), limits?.sevenDay ?? null, nowMs),
      limits?.sevenDay?.usedPercentage ?? 0,
      2,
    ],
  ];
  let room = true;
  for (const [parts, percent, stops] of windows) {
    room = room && cx + usageWidth(parts) <= end;
    if (room) cx = usage(grid, cx, parts, percent / 100, stops);
  }
  const asOf = usageAge(limits ?? null, nowMs);
  if (asOf) {
    room = room && cx + cellLength(asOf) + 2 <= end;
    if (room) cx = grid.text(cx, 0, asOf, p.dim) + 2;
  }
  const output = scene.actors.reduce((sum, a) => sum + a.session.tokens.output, 0);
  const label = `${tr('agentMonitor.outputTokens')} `;
  const count = formatCount(output);
  let odometer = odometers.get(scene);
  if (!odometer) odometers.set(scene, (odometer = new Odometer()));
  odometer.step(output, dt, scene.clock);
  if (room && cx + 3 + cellLength(label) + cellLength(count) <= end) {
    cx = grid.text(grid.text(cx, 0, '│', p.line) + 2, 0, label, p.dim);
    odometer.draw(grid, cx, 0, p.text, scene.clock);
  }
  if (paused && Math.floor(performance.now() / 500) % 2)
    grid.text(grid.cols - cellLength(clock) - cellLength(word) - 3, 0, word, p.yellow);
  grid.text(grid.cols - cellLength(clock) - 1, 0, clock, p.text);
}

/** Where things were drawn, for clicks. */
export type Geometry = {
  play?: { y0: number; y1: number };
  fill?: { x0: number; slot: number; y0: number; y1: number };
  table?: { x0: number; x1: number; y0: number };
};

const characterWidth = (grid: Grid) => 18 * (grid.cw / 2);

export function drawPlay(
  grid: Grid,
  scene: Scene,
  selected: number,
  area: number[],
  dt: number,
  nowMs: number,
  geometry: Geometry,
) {
  const [x, y, w, h] = area;
  const { cw, ch, palette: p } = grid;
  const t = scene.clock;
  const sx = cw / 2;
  const sy = ch / 2;
  const sw = characterWidth(grid);
  const x0 = x * cw + cw;
  const x1 = (x + w) * cw - cw - sw;
  const span = x1 - x0;
  const ground = (y + h - 2) * ch + 4;
  const usage = scene.snapshot?.usage;
  const limited = (usage?.rateLimitedUntil ?? 0) > nowMs;
  drawSky(
    grid,
    { left: x * cw + cw, right: (x + w) * cw - cw, top: y * ch, ground },
    weatherOf(usage?.fiveHour?.usedPercentage ?? null, limited),
    nowMs,
    t,
  );
  grid.g.fillStyle = p.faint;
  for (let px = x * cw + cw; px < (x + w) * cw - cw; px += sx)
    grid.g.fillRect(Math.round(px), ground + 1, Math.max(1, Math.round(sx * 0.5)), 1);
  geometry.play = { y0: y * ch, y1: (y + h) * ch };
  const actors = scene.actors;
  if (!actors.length) {
    const text = tr('agentMonitor.empty');
    grid.text(x + Math.max(0, (w - cellLength(text)) >> 1), y + (h >> 1) - 1, text, p.dim);
    return;
  }
  const n = actors.length;
  const f8 = Math.floor(t * 8);
  const f6 = Math.floor(t * 6);
  const f3 = Math.floor(t * 3);
  const clashes = clashesOf(scene);
  const glares = glaresOf(clashes);
  actors.forEach((actor, k) => {
    const home = x0 + (span * (k + 0.5)) / n;
    const pose = poseOf(actor.session, nowMs);
    const working = busy(pose);
    const compacting = actor.compactUntil > t;
    if (actor.x === null) {
      actor.x = home;
      actor.targetX = home;
    }
    if (working || pose === 'wait' || compacting) actor.targetX = home;
    else if (pose === 'sleep') {
      if (Math.abs(actor.x - home) > span / n / 2) actor.targetX = home;
    }
    // A resting character wanders near its own place.
    else if (Math.abs(actor.targetX - actor.x) < 1 && Math.random() < dt * 0.4)
      actor.targetX = home + (Math.random() - 0.5) * Math.max(0, span / n - sw * 1.2);
    const d = actor.targetX - actor.x;
    let moving = false;
    if (Math.abs(d) > 0.5 && dt > 0) {
      const speed = working || pose === 'wait' ? 110 : 30;
      actor.x += Math.sign(d) * Math.min(Math.abs(d), speed * dt);
      moving = true;
    }
    actor.x = Math.max(x0, Math.min(x1, actor.x));

    drawCharacter(grid, actor, pose, actor.x, ground, t, {
      moving,
      direction: moving ? Math.sign(d) : 0,
      flash: compacting && f8 % 2 === 1,
      glare: glares.get(actor),
    });

    const center = actor.x + sw / 2;
    const look = personalityOf(actor.number, actor.key);
    // Above the hat, with room for a hop.
    const by = ground - (6 + headroom(look.accessory)) * sy - ch * 0.55;
    let bubble = '';
    let color = p.dim;
    if (compacting) [bubble, color] = [`${tr(poseLabel.compact)}…`, p.warning];
    else if (pose === 'think') [bubble, color] = [['·', '· °', '· ° ·'][f3 % 3], p.magenta];
    else if (working) [bubble, color] = [`› ${tr(poseLabel[pose])}`, p.cyan];
    else if (pose === 'wait')
      [bubble, color] = [f3 % 2 ? tr('agentMonitor.bubbleAllow') : '', p.yellow];
    else if (pose === 'sleep')
      [bubble, color] = [['z', 'zZ', 'zZz'][Math.floor(t * 1.5) % 3], p.dim];
    if (bubble) grid.textAt(center - (cellLength(bubble) * cw) / 2, by, bubble, color);
    if (k === selected) {
      // Above the bubble when the area is tall enough, otherwise beside it.
      const above = by - ch * 0.9 >= y * ch + ch * 0.6;
      const side = (Math.max(6, cellLength(bubble)) / 2 + 1.5) * cw;
      grid.textAt(
        center - cw / 2 - (above ? 0 : side),
        above ? by - ch * 0.9 : by,
        '▼',
        p.character,
      );
    }
    const number = String(actor.number);
    // Long names are cut to the character's share of the width, and a tag stays in that share
    // while its character wanders, so neighbors' tags do not overlap.
    const share = Math.floor(span / n / cw) - 2;
    const name = clipCells(actor.session.name, Math.max(4, share - cellLength(number) - 1));
    const slot = home + sw / 2;
    const lx = centerWithin(
      center,
      (cellLength(number) + 1 + cellLength(name)) * cw,
      slot - span / n / 2 + cw,
      slot + span / n / 2 - cw,
    );
    const ly = ground + ch * 0.8;
    grid.textAt(lx, ly, number, sessionColors(grid, actor).accent);
    grid.textAt(lx + (cellLength(number) + 1) * cw, ly, name, k === selected ? p.title : p.dim);

    // Subagents: small characters following their parent.
    [...actor.subs.values()].forEach((sub, i) => {
      const step = 12 * MINI_SCALE * sx;
      let tx = actor.x! + sw + sx * 2 + i * step;
      if (tx > x1 + sw - 10 * MINI_SCALE * sx) tx = actor.x! - (i + 1) * step;
      if (sub.x === null) sub.x = actor.x! + sw / 2;
      sub.x += (tx - sub.x) * Math.min(1, dt * 3);
      if (sub.doneAt !== null && Math.floor(t * 12) % 2) return;
      const active = sub.doneAt === null;
      const hop = active && Math.floor(t * 5 + sub.phase) % 2 ? -1 : 0;
      drawMini(grid, sub, sub.x, ground + hop, active && f6 % 2 === 1, active);
      if (active)
        grid.textAt(
          sub.x + 4 * MINI_SCALE * sx,
          ground - (4 + MINI_HEAD) * MINI_SCALE * sy - ch * 0.5,
          '·',
          p.magenta,
        );
    });
  });
  // Two sessions editing the same file: a bolt between them, above the other characters' bodies.
  clashes.forEach(({ left, right }, i) => {
    if (left.x === null || right.x === null || right.x - left.x < sw) return;
    drawSpark(grid, left.x + sw, right.x, ground - 5.5 * sy, t, i + 1);
  });
}

export function drawFill(
  grid: Grid,
  scene: Scene,
  selected: number,
  area: number[],
  geometry: Geometry,
) {
  const [x, y, w, h] = area;
  const p = grid.palette;
  const t = scene.clock;
  const actors = scene.actors;
  if (!actors.length) return;
  const slot = Math.max(6, Math.floor(w / actors.length));
  geometry.fill = { x0: x * grid.cw, slot: slot * grid.cw, y0: y * grid.ch, y1: (y + h) * grid.ch };
  actors.forEach((actor, k) => {
    const sx = x + k * slot;
    if (sx + 6 > x + w) return;
    const colors = sessionColors(grid, actor);
    const subs = [...actor.subs.values()].slice(0, 4);
    const vial = 4;
    // As narrow as a gauge, however wide the slot: a wide tank reads as a pool, not a tube.
    const tw = Math.min(TANK_MAX, Math.max(6, slot - 2 - subs.length * (vial + 1)));
    const th = h - 2;
    const sel = k === selected;
    // The tank and its vials stand in the middle of the slot; the labels start under the tank and
    // may run to the slot's end.
    const block = tw + subs.length * (vial + 1);
    const bx = sx + 1 + Math.max(0, Math.floor((slot - 2 - block) / 2));
    const room = sx + slot - 1 - bx;
    drawTank(
      grid,
      {
        level: actor.level,
        activity: actor.activity,
        phase: actor.phase,
        seed: actor.number * 97,
        particles: actor.particles,
        embers: actor.embers,
        glow: glowOf(t, actor.glowAt),
        selected: sel,
        draining: actor.compactUntil > t,
        stops: colors.stops,
      },
      bx,
      y,
      tw,
      th,
      t,
    );
    if (actor.compactUntil > t && Math.floor(t * 4) % 2)
      grid.text(bx + 1, y, tr(poseLabel.compact), p.warning);
    subs.forEach((sub, i) => {
      const vx = bx + tw + 1 + i * (vial + 1);
      const vh = Math.max(4, Math.floor(th * 0.55));
      const done = sub.doneAt !== null;
      drawTank(
        grid,
        {
          level: sub.level * 0.9,
          activity: done ? 1.5 : 0.5,
          phase: sub.phase,
          seed: 7 + i * 13,
          mini: true,
          flash: done,
          stops: colors.stops,
        },
        vx,
        y + th - vh,
        vial,
        vh,
        t,
      );
      grid.text(vx + 1, y + th, (sub.view.agentType ?? '?').slice(0, 1), colors.accent);
    });
    const ly = y + th;
    if (sel) grid.band(bx, ly, room, 2, p.selection);
    const cx = grid.text(bx + 1, ly, String(actor.number), colors.accent);
    // The vials' letters share the name's row: with vials, the name stops at the tank's edge.
    const nameRoom = subs.length ? tw : room;
    grid.text(cx + 1, ly, actor.session.name, sel ? p.title : p.text, nameRoom - 3);
    const context = actor.session.context;
    const warn = context.percent > 80;
    let px = grid.text(
      bx + 1,
      ly + 1,
      `${context.windowKnown ? '' : '~'}${Math.round(context.percent)}%`,
      warn ? p.warning : p.text,
    );
    if (warn && Math.floor(t * 3) % 2) px = grid.text(px, ly + 1, '!', p.warning);
    const model = (actor.session.model ?? '').replace(/^claude-/, '');
    grid.text(px + 1, ly + 1, model, p.dim, Math.max(0, room - (px - bx) - 1));
  });
}

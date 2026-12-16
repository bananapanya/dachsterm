import { tr, type MessageKey } from '../../lib/i18n';
import { cellLength, centerWithin, clipCells, clockTime, formatCount, formatSpan } from './format';
import type { Grid } from './grid';
import { drawCharacter, drawMini, headroom, MINI_SCALE, personalityOf } from './character';
import { characterScale, minisBeside, type Span } from './crowd';
import { drawMessageLines } from './drawMessages';
import { busy, poseOf, type Actor, type Pose, type Scene } from './scene';
import { MINI_HEAD } from './hats';
import { Odometer } from './odometer';
import { drawSky, weatherOf } from './sky';
import { clashesOf, drawSpark, glaresOf } from './spark';
import { codexWindows, runOutAt, usageAge } from './usage';
import type { LimitWindow, MachineView } from './types';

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

const outputOf = (scene: Scene) => scene.actors.reduce((n, a) => n + a.session.tokens.output, 0);

/** The output count is climbing, so the header changes with every frame. */
export const headerMoves = (scene: Scene) =>
  odometers.get(scene)?.moving(outputOf(scene), scene.clock) ?? true;

export function drawHeader(grid: Grid, scene: Scene, nowMs: number, dt: number, paused: boolean) {
  const p = grid.palette;
  const snapshot = scene.snapshot;
  const clock = clockTime(nowMs);
  const word = tr('agentMonitor.paused');
  const brand = tr('agentMonitor.brand');
  // A window too narrow for both keeps the name and leaves the clock out.
  const timed = grid.cols >= cellLength(brand) + cellLength(clock) + 6;
  const blink =
    timed && paused && grid.cols >= cellLength(brand) + cellLength(clock) + cellLength(word) + 8;
  const end = timed ? grid.cols - cellLength(clock) - 3 - (blink ? cellLength(word) + 2 : 0) : 0;
  let cx = grid.text(1, 0, brand, p.character, grid.cols - 2);
  if (cx + 4 <= end) cx = grid.text(cx + 2, 0, '│', p.line) + 2;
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
  const codex = codexWindows(snapshot?.codexUsage);
  // Only Codex running and nothing known of Claude Code's limits: its unknowns are left out.
  const claude = limits || scene.actors.some((a) => a.session.program !== 'codex');
  if (!claude && codex.length) windows.length = 0;
  for (const window of codex)
    windows.push([usageParts(window.label, window.limit, nowMs), window.limit.usedPercentage, 3]);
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
  const output = outputOf(scene);
  const label = `${tr('agentMonitor.outputTokens')} `;
  const count = formatCount(output);
  let odometer = odometers.get(scene);
  if (!odometer) odometers.set(scene, (odometer = new Odometer()));
  odometer.step(output, dt, scene.clock);
  if (room && cx + 3 + cellLength(label) + cellLength(count) <= end) {
    cx = grid.text(grid.text(cx, 0, '│', p.line) + 2, 0, label, p.dim);
    odometer.draw(grid, cx, 0, p.text, scene.clock);
  }
  if (blink && Math.floor(performance.now() / 500) % 2)
    grid.text(grid.cols - cellLength(clock) - cellLength(word) - 3, 0, word, p.yellow);
  if (timed) grid.text(grid.cols - cellLength(clock) - 1, 0, clock, p.text);
}

/** Where things were drawn, for clicks. */
export type Geometry = {
  /** `width` is a character's. */
  play?: { x0: number; x1: number; y0: number; y1: number; width: number };
  context?: { x0: number; x1: number; slot: number; y0: number; y1: number } & Span;
  table?: { x0: number; x1: number; y0: number } & Span;
  /** The ended sessions' rows: `first` is the ended session in the top one. */
  ended?: { y0: number; first: number; rows: number };
};

/** What each pose says over a character whose place has no room for its words. */
const shortBubble = (pose: Pose, working: boolean) =>
  working ? '›' : pose === 'wait' ? '?' : pose === 'sleep' ? 'z' : '';

/**
 * The characters of the sessions in `span`, on the ground under the sky. Each keeps to its place;
 * where the places are narrow the characters are drawn smaller, with shorter labels and bubbles
 * and only the subagents that fit, the rest as a count.
 */
export function drawPlay(
  grid: Grid,
  scene: Scene,
  span: Span,
  selected: number,
  area: number[],
  dt: number,
  nowMs: number,
  geometry: Geometry,
) {
  const [x, y, w, h] = area;
  const { cw, ch, palette: p } = grid;
  const t = scene.clock;
  const inner = (w - 2) * cw;
  const n = span.count;
  const fullWidth = 18 * (cw / 2);
  const wanted = characterScale(inner / Math.max(1, n), fullWidth, 6 * MINI_SCALE * cw);
  const scale = grid.crispScale(wanted, 0.5);
  // Another width moves every place: the characters stand at theirs at once.
  const resized = scene.play.width !== inner;
  scene.play.scale = scale;
  scene.play.width = inner;
  const sx = (cw / 2) * scale;
  const sy = (ch / 2) * scale;
  const sw = fullWidth * scale;
  const x0 = x * cw + cw;
  // Narrower than one character, they all stand at the left edge.
  const x1 = Math.max(x0, (x + w) * cw - cw - sw);
  const reach = x1 - x0;
  const place = inner / Math.max(1, n);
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
  for (let px = x * cw + cw; px < (x + w) * cw - cw; px += cw / 2)
    grid.g.fillRect(Math.round(px), ground + 1, Math.max(1, Math.round(cw / 4)), 1);
  geometry.play = { x0: x * cw, x1: (x + w) * cw, y0: y * ch, y1: (y + h) * ch, width: sw };
  if (!scene.actors.length) {
    const text = tr('agentMonitor.empty');
    grid.text(x + Math.max(0, (w - cellLength(text)) >> 1), y + (h >> 1) - 1, text, p.dim);
    return;
  }
  const f8 = Math.floor(t * 8);
  const f6 = Math.floor(t * 6);
  const f3 = Math.floor(t * 3);
  const clashes = clashesOf(scene);
  const glares = glaresOf(clashes);
  const step = 12 * MINI_SCALE * sx;
  scene.actors.forEach((actor, index) => {
    const k = index - span.first;
    if (k < 0 || k >= n) {
      // Out of view: it comes back at its place.
      actor.x = null;
      for (const sub of actor.subs.values()) sub.x = null;
      return;
    }
    const subs = [...actor.subs.values()];
    const shown = minisBeside(subs.length, place, sw, step);
    const middle = x0 + (reach * (k + 0.5)) / n;
    // A full place: the character moves over for the subagents at its right.
    const over = sw / 2 + shown * step - place / 2;
    const home = middle - (shown ? Math.max(0, Math.min(over, (place - sw) / 2)) : 0);
    /** How far a resting character wanders from its place, to both sides together. */
    const wander = Math.max(0, reach / n - sw * 1.2 - shown * step);
    const pose = poseOf(actor.session, nowMs);
    const working = busy(pose);
    const compacting = actor.compactUntil > t;
    // Without movement (reduced motion, or paused while its place moved) it stands there at once.
    const away = actor.x !== null && Math.abs(actor.x - home) > place / 2;
    if (actor.x === null || resized || scene.still || (dt === 0 && away)) {
      actor.x = home;
      actor.targetX = home;
    }
    if (working || pose === 'wait' || compacting) actor.targetX = home;
    else if (pose === 'sleep') {
      if (Math.abs(actor.x - home) > wander / 2 + 1) actor.targetX = home;
    }
    // The places moved, as sessions came or went: back to its own.
    else if (Math.abs(actor.targetX - home) > place) actor.targetX = home;
    // A resting character wanders near its own place.
    else if (Math.abs(actor.targetX - actor.x) < 1 && Math.random() < dt * 0.4)
      actor.targetX = home + (Math.random() - 0.5) * wander;
    const d = actor.targetX - actor.x;
    let moving = false;
    if (Math.abs(d) > 0.5 && dt > 0) {
      const speed = working || pose === 'wait' ? 110 : 30;
      actor.x += Math.sign(d) * Math.min(Math.abs(d), speed * dt);
      moving = true;
    }
    actor.x = Math.max(x0, Math.min(x1, actor.x));

    const move = {
      moving,
      direction: moving ? Math.sign(d) : 0,
      flash: compacting && f8 % 2 === 1,
      glare: glares.get(actor),
    };
    drawCharacter(grid, actor, pose, actor.x, ground, t, move, scale);

    const center = actor.x + sw / 2;
    const look = personalityOf(actor.number, actor.key);
    // Above the hat, with room for a hop; in a short zone, as high as the zone goes.
    const by = Math.max(
      y * ch + ch * 0.5,
      ground - (6 + headroom(look.accessory, actor.session.program)) * sy - ch * 0.55,
    );
    let bubble = '';
    let color = p.dim;
    if (compacting) [bubble, color] = [`${tr(poseLabel.compact)}…`, p.warning];
    else if (pose === 'think') [bubble, color] = [['·', '· °', '· ° ·'][f3 % 3], p.magenta];
    else if (working) [bubble, color] = [`› ${tr(poseLabel[pose])}`, p.cyan];
    else if (pose === 'wait')
      [bubble, color] = [f3 % 2 ? tr('agentMonitor.bubbleAllow') : '', p.yellow];
    else if (pose === 'sleep')
      [bubble, color] = [['z', 'zZ', 'zZz'][Math.floor(t * 1.5) % 3], p.dim];
    if (cellLength(bubble) * cw > place) bubble = shortBubble(pose, working);
    if (bubble) grid.textAt(center - (cellLength(bubble) * cw) / 2, by, bubble, color);
    if (index === selected) {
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
    const share = Math.floor(reach / n / cw) - 2 - cellLength(number) - 1;
    // A few letters tell nothing: the number alone, which the table and the tanks repeat.
    const name = share < 4 ? '' : clipCells(actor.session.name, share);
    const slot = middle + sw / 2;
    const lx = centerWithin(
      center,
      (cellLength(number) + (name ? 1 + cellLength(name) : 0)) * cw,
      slot - reach / n / 2 + (name ? cw : 0),
      slot + reach / n / 2 - (name ? cw : 0),
    );
    const ly = ground + ch * 0.8;
    grid.textAt(lx, ly, number, sessionColors(grid, actor).accent);
    grid.textAt(lx + (cellLength(number) + 1) * cw, ly, name, index === selected ? p.title : p.dim);

    // Subagents: small characters following their parent.
    subs.forEach((sub, i) => {
      if (i >= shown) {
        sub.x = null;
        return;
      }
      let tx = actor.x! + sw + sx * 2 + i * step;
      if (tx > x1 + sw - 10 * MINI_SCALE * sx) tx = actor.x! - (i + 1) * step;
      if (sub.x === null) sub.x = actor.x! + sw / 2;
      sub.x += (tx - sub.x) * (dt === 0 ? 1 : Math.min(1, dt * 3));
      if (sub.doneAt !== null && Math.floor(t * 12) % 2) return;
      const active = sub.doneAt === null;
      const hop = active && Math.floor(t * 5 + sub.phase) % 2 ? -1 : 0;
      drawMini(grid, sub, sub.x, ground + hop, active && f6 % 2 === 1, active, scale);
      // The last one carries the count of those without room.
      const rest = i === shown - 1 ? subs.length - shown : 0;
      if (active || rest)
        grid.textAt(
          sub.x + (rest ? 0 : 4 * MINI_SCALE * sx),
          ground - (4 + MINI_HEAD) * MINI_SCALE * sy - ch * 0.5,
          rest ? `+${rest}` : '·',
          p.magenta,
        );
    });
  });
  // Two sessions editing the same file: a bolt between them, above the other characters' bodies.
  clashes.forEach(({ left, right }, i) => {
    if (left.x === null || right.x === null || right.x - left.x < sw) return;
    drawSpark(grid, left.x + sw, right.x, ground - 5.5 * sy, t, i + 1);
  });
  drawMessageLines(grid, scene, area, ground, nowMs);
}

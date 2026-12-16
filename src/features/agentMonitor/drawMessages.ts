/**
 * Drawing messages between agents (AW.9): a dotted line from the sender's character to the
 * receiver's with the summary in a bubble while a message is new, a line in the log zone, and the
 * selected session's latest messages in its detail.
 */
import {
  messageLine,
  messageRoute,
  placeOf,
  type FedMessage,
  type MessageParty,
} from './agentMessages';
import { MINI_SCALE } from './character';
import { cellLength, clockTime } from './format';
import type { Grid } from './grid';
import type { Actor, Scene, SubActor } from './scene';

/** How long a new message is drawn in the play zone, and how long its line takes to reach across. */
export const MESSAGE_SHOW_MS = 4500;
const REACH_MS = 600;
const FADE_MS = 1000;
/** At most this many messages are drawn at once: the newest. */
const SHOWN = 2;

const accent = (grid: Grid, actor: Actor) =>
  grid.palette.sessions[(actor.number - 1) % grid.palette.sessions.length].accent;

const center = (grid: Grid, scale: number, actor: Actor, sub: SubActor | null) => {
  const sx = (grid.cw / 2) * scale;
  if (sub?.x != null) return sub.x + 4 * MINI_SCALE * sx;
  return actor.x === null ? null : actor.x + 9 * sx;
};

/**
 * The new messages between characters on screen, over the play zone `[x, y, w, h]` whose ground is
 * at `ground` pixels. Nothing moves with reduced motion: messages are left to the log then.
 */
export function drawMessageLines(
  grid: Grid,
  scene: Scene,
  area: readonly number[],
  ground: number,
  nowMs: number,
) {
  if (scene.still) return;
  const [x, y, w] = area;
  const { g, cw, ch } = grid;
  const left = x * cw + cw;
  const right = (x + w) * cw - cw;
  const top = y * ch;
  for (const m of scene.messages.fresh(nowMs, MESSAGE_SHOW_MS).slice(-SHOWN)) {
    const from = placeOf<Actor, SubActor>(m.from, scene.actors);
    const to = placeOf<Actor, SubActor>(m.to, scene.actors);
    if (!from || !to) continue;
    const x0 = center(grid, scene.play.scale, from.actor, from.sub);
    const x1 = center(grid, scene.play.scale, to.actor, to.sub);
    if (x0 === null || x1 === null) continue;
    const route = messageRoute(x0, x1, left, right, cw, m.summary);
    if (!route) continue;
    const age = nowMs - m.seenAt;
    const reach = Math.min(1, age / REACH_MS);
    const alpha = Math.max(0, Math.min(1, (MESSAGE_SHOW_MS - age) / FADE_MS));
    const color = accent(grid, from.actor);
    const y0 = ground - 4 * (ch / 2) * scene.play.scale;
    // The control point that puts the arch's top just under the bubble.
    const peak = 2 * (top + ch * 1.6) - y0;
    // A dotted arch over the characters between, drawn out from the sender.
    g.save();
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = 1.5;
    g.setLineDash([2, 4]);
    g.lineDashOffset = -age / 40;
    g.beginPath();
    const steps = 24;
    for (let i = 0; i <= steps * reach; i++) {
      const u = i / steps;
      const px = x0 + (x1 - x0) * u;
      const py = (1 - u) * (1 - u) * y0 + 2 * u * (1 - u) * peak + u * u * y0;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.stroke();
    g.setLineDash([]);
    if (reach >= 1) {
      const by = top + 2;
      const bw = (cellLength(route.text) + 2) * cw;
      g.clearRect(route.bubbleX, by, bw, ch - 2);
      g.strokeStyle = color;
      g.lineWidth = 1;
      g.strokeRect(route.bubbleX + 0.5, by + 0.5, bw - 1, ch - 3);
      grid.textAt(route.bubbleX + cw, by + ch / 2, route.text, grid.palette.text);
    }
    g.restore();
  }
}

/** A side's name in its session's color when it has a character, otherwise plain. */
function partyColor(grid: Grid, scene: Scene | null, party: MessageParty, plain: string) {
  const place = scene ? placeOf<Actor, SubActor>(party, scene.actors) : null;
  return place ? accent(grid, place.actor) : plain;
}

/**
 * One message as a row from cell `x`, `w` cells wide: the time, then `from → to: summary`, the
 * summary cut to what is left. `scene` colors the sides that have characters.
 */
export function drawMessageRow(
  grid: Grid,
  scene: Scene | null,
  m: FedMessage,
  x: number,
  y: number,
  w: number,
  time: string,
) {
  const p = grid.palette;
  let cx = grid.text(x, y, time, p.dim) + 1;
  const line = messageLine(m, w - (cx - x));
  cx = grid.text(cx, y, line.from, partyColor(grid, scene, m.from, p.text));
  cx = grid.text(cx + 1, y, '→', p.dim);
  cx = grid.text(cx + 1, y, line.to, partyColor(grid, scene, m.to, p.text));
  if (line.summary) grid.text(grid.text(cx, y, ':', p.dim) + 1, y, line.summary, p.text);
}

/** The log zone's row for a message. */
export const drawMessageLog = (
  grid: Grid,
  scene: Scene,
  m: FedMessage,
  x: number,
  y: number,
  w: number,
) => drawMessageRow(grid, scene, m, x, y, w, clockTime(m.at));

/**
 * The selected session's latest messages, newest first, in the detail rows from `y` up to `end`.
 * Returns the row after them.
 */
export function drawMessageList(
  grid: Grid,
  messages: readonly FedMessage[],
  x: number,
  y: number,
  w: number,
  end: number,
) {
  for (const m of [...messages].reverse()) {
    if (y >= end) break;
    drawMessageRow(grid, null, m, x, y, w, clockTime(m.at).slice(0, 5));
    y++;
  }
  return y;
}

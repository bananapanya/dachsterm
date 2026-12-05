import { tr } from '../../lib/i18n';
import { drawHistory, historyLevels, historySpan } from './contextHistory';
import { glowOf } from './embers';
import { cellLength, clockTime, modelLabel } from './format';
import type { Grid } from './grid';
import { poseLabel, sessionColors, type Geometry } from './drawTop';
import type { Scene } from './scene';
import { drawTank } from './tank';

/** The widest a session's tank grows, in cells. */
const TANK_MAX = 14;
/** The narrowest history worth drawing beside a tank, in cells. */
const HISTORY_MIN = 16;

/**
 * The context zone: each session's tank, its subagents' vials, and, where its slot has room to
 * spare, the context over time beside the tank.
 */
export function drawContext(
  grid: Grid,
  scene: Scene,
  selected: number,
  area: number[],
  nowMs: number,
  geometry: Geometry,
) {
  const [x, y, w, h] = area;
  const p = grid.palette;
  const t = scene.clock;
  const actors = scene.actors;
  if (!actors.length) return;
  const slot = Math.max(6, Math.floor(w / actors.length));
  geometry.context = {
    x0: x * grid.cw,
    slot: slot * grid.cw,
    y0: y * grid.ch,
    y1: (y + h) * grid.ch,
  };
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
    // The tank and its vials stand in the middle of the slot, or at its left with the history
    // in the room beside them; the labels start under the tank and may run to the slot's end.
    const block = tw + subs.length * (vial + 1);
    const spare = slot - 2 - block;
    const history = spare - 3 >= HISTORY_MIN ? spare - 3 : 0;
    const bx = sx + 1 + (history ? 1 : Math.max(0, Math.floor(spare / 2)));
    const hx = bx + block + 2;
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
    const context = actor.session.context;
    const span = historySpan(actor.session.contextHistory, nowMs);
    if (history) {
      const points = [...actor.session.contextHistory, [nowMs, context.used] as const];
      const levels = historyLevels(points, context.window, span.from, span.to, history * 2);
      drawHistory(grid, levels, colors.stops, sel, hx, y, th);
    }
    if (sel) grid.band(bx, ly, room, 2, p.selection);
    // When the history begins and now, together at its right end, so the model keeps its room.
    const times = history
      ? `${clockTime(span.from).slice(0, 5)}–${clockTime(span.to).slice(0, 5)}`
      : '';
    if (history) grid.text(hx + history - cellLength(times), ly + 1, times, p.dim);
    const cx = grid.text(bx + 1, ly, String(actor.number), colors.accent);
    // The vials' letters share the name's row: with vials, the name stops at the tank's edge.
    const nameRoom = subs.length ? tw : room;
    grid.text(cx + 1, ly, actor.session.name, sel ? p.title : p.text, nameRoom - 3);
    const warn = context.percent > 80;
    let px = grid.text(
      bx + 1,
      ly + 1,
      `${context.windowKnown ? '' : '~'}${Math.round(context.percent)}%`,
      warn ? p.warning : p.text,
    );
    if (warn && Math.floor(t * 3) % 2) px = grid.text(px, ly + 1, '!', p.warning);
    const model = modelLabel(actor.session.model, actor.session.effort);
    const modelEnd = history ? hx + history - cellLength(times) - 1 : bx + room;
    grid.text(px + 1, ly + 1, model, p.dim, Math.max(0, modelEnd - px - 1));
  });
}

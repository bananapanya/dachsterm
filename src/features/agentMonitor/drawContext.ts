import { tr } from '../../lib/i18n';
import { glowOf } from './embers';
import { modelLabel } from './format';
import type { Grid } from './grid';
import { drawSubagentPipes } from './drawSubagents';
import { poseLabel, sessionColors, type Geometry } from './drawTop';
import type { Scene } from './scene';
import { drawTank } from './tank';

/** The widest a session's tank grows, in cells. */
const TANK_MAX = 14;
/** The narrowest the room beside a tank gets: room under a pipe for its mark, context and time. */
const SIDE_MIN = 14;
/** The widest the subagents' pipes grow; their labels share the width. */
const PIPES_MAX = 30;

/** The context zone: each session's tank and, beside it, its subagents' pipes. */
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
    const subs = [...actor.subs.values()];
    const beside = subs.length > 0;
    // As narrow as a gauge, however wide the slot: a wide tank reads as a pool, not a tube.
    const tw = Math.min(TANK_MAX, Math.max(6, slot - 2 - (beside ? SIDE_MIN + 1 : 0)));
    const room0 = Math.min(PIPES_MAX, slot - 3 - tw);
    const side = beside && room0 >= 8 ? room0 : 0;
    const th = h - 2;
    const sel = k === selected;
    // The tank stands in the middle of the slot, or at its left with the room beside it; the
    // labels start under the tank and may run to the slot's end.
    const spare = slot - 2 - tw;
    const bx = sx + 1 + (side ? 0 : Math.max(0, Math.floor(spare / 2)));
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
    if (side) drawSubagentPipes(grid, subs, colors.stops, [bx + tw + 1, y, side, th], t, nowMs);
    const ly = y + th;
    const context = actor.session.context;
    if (sel) grid.band(bx, ly, room, 2, p.selection);
    const cx = grid.text(bx + 1, ly, String(actor.number), colors.accent);
    grid.text(cx + 1, ly, actor.session.name, sel ? p.title : p.text, room - 3);
    const warn = context.percent > 80;
    let px = grid.text(
      bx + 1,
      ly + 1,
      `${context.windowKnown ? '' : '~'}${Math.round(context.percent)}%`,
      warn ? p.warning : p.text,
    );
    if (warn && Math.floor(t * 3) % 2) px = grid.text(px, ly + 1, '!', p.warning);
    const model = modelLabel(actor.session.model, actor.session.effort);
    grid.text(px + 1, ly + 1, model, p.dim, Math.max(0, bx + room - px - 1));
  });
}

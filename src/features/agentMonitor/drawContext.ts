import { tr } from '../../lib/i18n';
import { glowOf } from './embers';
import { modelLabel } from './format';
import type { Grid } from './grid';
import { kindRgb } from './kindColors';
import { drawSubagentPipes } from './drawSubagents';
import { poseLabel, sessionColors, type Geometry } from './drawTop';
import type { Scene } from './scene';
import { SLOT_MIN, type Span } from './crowd';
import { drawTank } from './tank';

/** The widest a session's tank grows, in cells. */
const TANK_MAX = 14;
/** The narrowest the room beside a tank gets: room under a pipe for its mark, context and time. */
const SIDE_MIN = 14;
/** The widest the subagents' pipes grow; their labels share the width. */
const PIPES_MAX = 30;
/** The widest the scene grows, and the narrowest it takes beside the pipes rather than above. */
const AMBIENT_MAX = 96;
const AMBIENT_BESIDE = 12;

/**
 * The context zone: the tank of each session in `span` and, beside it, its subagents' pipes at the bottom and
 * its scene: beside the pipes where the slot is wide, in the rows above them where it is not.
 */
export function drawContext(
  grid: Grid,
  scene: Scene,
  span: Span,
  selected: number,
  area: number[],
  nowMs: number,
  geometry: Geometry,
) {
  const [x, y, w, h] = area;
  const p = grid.palette;
  const t = scene.clock;
  const actors = scene.actors.slice(span.first, span.first + span.count);
  if (!actors.length) return;
  const slot = Math.max(SLOT_MIN, Math.floor(w / actors.length));
  geometry.context = {
    x0: x * grid.cw,
    x1: (x + w) * grid.cw,
    slot: slot * grid.cw,
    ...span,
    y0: y * grid.ch,
    y1: (y + h) * grid.ch,
  };
  actors.forEach((actor, k) => {
    const sx = x + k * slot;
    if (sx + 6 > x + w) return;
    const colors = sessionColors(grid, actor);
    const subs = [...actor.subs.values()];
    // As narrow as a gauge, however wide the slot: a wide tank reads as a pool, not a tube.
    const tw = Math.min(TANK_MAX, Math.max(6, slot - 3 - SIDE_MIN));
    const room0 = Math.min(PIPES_MAX + 2 + AMBIENT_MAX, slot - 3 - tw);
    const side = room0 >= 8 ? room0 : 0;
    // A zone too short for a tank keeps the labels.
    const th = Math.max(0, h - 2);
    const sel = span.first + k === selected;
    // The tank stands in the middle of the slot, or at its left with the room beside it; the
    // labels start under the tank and may run to the slot's end.
    const spare = slot - 2 - tw;
    const bx = sx + 1 + (side ? 0 : Math.max(0, Math.floor(spare / 2)));
    const room = sx + slot - 1 - bx;
    if (th > 0)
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
    if (th > 0 && actor.compactUntil > t && Math.floor(t * 4) % 2)
      grid.text(bx + 1, y, tr(poseLabel.compact), p.warning);
    if (side && th > 0) {
      const sx0 = bx + tw + 1;
      // Side by side the pipes take half the room, up to their widest; the scene takes the rest.
      const across = subs.length > 0 && side >= SIDE_MIN + 2 + AMBIENT_BESIDE;
      const half = Math.max(SIDE_MIN, Math.floor((side - 2) / 2));
      const pipes = Math.min(PIPES_MAX, across ? half : side);
      const top = drawSubagentPipes(grid, subs, colors.stops, [sx0, y, pipes, th], t, nowMs);
      // Beside the pipes, or in the rows they leave with a blank row between.
      const ax = across ? sx0 + pipes + 2 : sx0 + 1;
      const ah = across ? th : top - y - (top < y + th ? 1 : 0);
      const aw = Math.min(AMBIENT_MAX, sx0 + side - ax);
      const paints = { stops: colors.stops, kinds: kindRgb(p) };
      if (aw >= 4 && ah >= 2) actor.ambient.draw(grid, ax, y, aw, ah, paints, t);
    }
    const ly = y + th;
    const context = actor.session.context;
    if (ly >= y + h) return;
    if (sel) grid.band(bx, ly, room, Math.min(2, y + h - ly), p.selection);
    const cx = grid.text(bx + 1, ly, String(actor.number), colors.accent);
    grid.text(cx + 1, ly, actor.session.name, sel ? p.title : p.text, room - 3);
    if (ly + 1 >= y + h) return;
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

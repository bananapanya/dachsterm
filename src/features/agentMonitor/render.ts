import { tr } from '../../lib/i18n';
import { drawFooter, drawLog, drawTable } from './drawBottom';
import { drawContext } from './drawContext';
import { fitAcross, spanNote, spanOf } from './crowd';
import { drawHeader, drawPlay, headerMoves, type Geometry } from './drawTop';
import { cellLength } from './format';
import type { Grid } from './grid';
import { layoutOf, type Zone } from './layout';
import { busy, poseOf, type Scene } from './scene';
import { drawTimeline } from './timeline';

/** The cells inside a zone's border, with `pad` blank columns at each side. */
const inside = (zone: Zone, pad: number) => [
  zone.x + 1 + pad,
  zone.y + 1,
  zone.w - 2 - 2 * pad,
  zone.h - 2,
];

/** What the last frames left on the canvas, so the next one draws again only what moves. */
export type Drawn = {
  geometry: Geometry;
  /** What the zones that hold still were drawn for; another value draws them again. */
  held: string;
  wavesAt: number;
};

export const nothingDrawn = (): Drawn => ({ geometry: {}, held: '', wavesAt: 0 });

/** The waves move four dots a second: drawing them this often in ms shows every step. */
const WAVES_MS = 60;

/**
 * Draws one frame over the last and returns where the selectable parts went. The characters and
 * the tanks are drawn every time and the waves every other time. The tables and the log hold
 * text whose marks blink at most six times a second, and are drawn again that often. `fresh`
 * draws everything: a new reading, another selection, size or theme.
 */
export function render(
  grid: Grid,
  scene: Scene,
  selected: number,
  dt: number,
  nowMs: number,
  paused: boolean,
  drawn: Drawn,
  fresh: boolean,
): Geometry {
  const p = grid.palette;
  const { g, cw, ch } = grid;
  const total = scene.actors.length;
  if (fresh) {
    grid.clear();
    drawn.geometry = {};
  } else grid.prepare();
  const { geometry } = drawn;
  const held = `${Math.floor(scene.clock * 6)} ${Math.floor(nowMs / 500)}`;
  const texts = fresh || held !== drawn.held;
  drawn.held = held;
  const layout = layoutOf(grid.cols, grid.rows, total);
  if (layout.header && (texts || headerMoves(scene))) {
    if (!fresh) grid.clearZone(0, 0, grid.cols, 1);
    drawHeader(grid, scene, nowMs, dt, paused);
  }
  const { play, context, timeline, sessions, log } = layout;
  const order = [play, context, timeline, sessions, log].filter((zone) => zone !== null);
  const frame = (zone: Zone, title: string, note = '', noteColor = p.dim) => {
    if (!fresh) grid.clearZone(zone.x, zone.y, zone.w, zone.h);
    const mark = '¹²³⁴⁵'[order.indexOf(zone)];
    grid.box(zone.x, zone.y, zone.w, zone.h, title, mark, note, noteColor);
  };
  /** The sessions a zone has room for, and its note when there are more: yellow if one waits. */
  const part = (zone: 'play' | 'context' | 'table', fit: number) => {
    const span = spanOf(scene.first[zone], total, fit, selected);
    scene.first[zone] = span.first;
    const waits = scene.actors.some(
      (a, k) => a.session.state === 'waiting' && (k < span.first || k >= span.first + span.count),
    );
    return { span, note: spanNote(span, total), color: waits ? p.yellow : p.dim };
  };
  if (play) {
    const working = scene.actors.filter((a) => busy(poseOf(a.session, nowMs))).length;
    const { span, note, color } = part('play', fitAcross(play.w - 4));
    const counts = tr('agentMonitor.playNote', { busy: working, count: total });
    frame(play, tr('agentMonitor.zonePlay'), note ? `${counts} · ${note}` : counts, color);
    // A short or narrow zone cuts what would leave its border: a hat, a neighbor's name.
    g.save();
    g.beginPath();
    g.rect((play.x + 0.5) * cw, (play.y + 0.5) * ch, (play.w - 1) * cw, (play.h - 1) * ch);
    g.clip();
    drawPlay(grid, scene, span, selected, inside(play, 0), dt, nowMs, geometry);
    g.restore();
  }
  if (context) {
    const area = inside(context, 1);
    const { span, note, color } = part('context', fitAcross(area[2]));
    frame(context, tr('agentMonitor.zoneContext'), note, color);
    grid.withDots('context', inside(context, 0), () =>
      drawContext(grid, scene, span, selected, area, nowMs, geometry),
    );
    // Without the play zone, the context zone says that nothing runs.
    if (!play && !total && area[3] > 0) {
      const text = tr('agentMonitor.empty');
      const x = area[0] + Math.max(0, (area[2] - cellLength(text)) >> 1);
      grid.text(x, area[1] + ((area[3] - 1) >> 1), text, p.dim, area[2]);
    }
  }
  if (timeline && (fresh || nowMs - drawn.wavesAt >= WAVES_MS || nowMs < drawn.wavesAt)) {
    drawn.wavesAt = nowMs;
    frame(timeline, tr('agentMonitor.zoneTimeline'));
    grid.withDots('timeline', inside(timeline, 0), () =>
      drawTimeline(grid, scene, inside(timeline, 1), nowMs, timeline.waveRows),
    );
  }
  if (sessions && texts) {
    const area = inside(sessions, 1);
    const { span, note, color } = part('table', area[3] - 1);
    frame(sessions, tr('agentMonitor.zoneSessions'), note, color);
    geometry.ended = undefined;
    drawTable(grid, scene, span, selected, area, nowMs, geometry);
  }
  if (log && texts) {
    frame(log, tr('agentMonitor.zoneLog'));
    drawLog(grid, scene, inside(log, 1));
  }
  if (layout.footer && fresh) drawFooter(grid, scene, grid.rows - 1);
  return geometry;
}

/**
 * The session under a click, by the column of the context zone, the nearest character or the table
 * row. An ended session's row gives its place after the running ones.
 */
export function pick(
  geometry: Geometry,
  scene: Scene,
  grid: Grid,
  mx: number,
  my: number,
): number | null {
  const count = scene.actors.length;
  const { context, play, table } = geometry;
  if (context && my >= context.y0 && my <= context.y1 && mx >= context.x0 && mx <= context.x1) {
    const k = Math.floor((mx - context.x0) / context.slot);
    if (k >= 0 && k < context.count) return context.first + k;
  }
  if (play && my >= play.y0 && my <= play.y1 && mx >= play.x0 && mx <= play.x1) {
    let best = -1;
    let distance = Infinity;
    scene.actors.forEach((actor, k) => {
      if (actor.x === null) return;
      const d = Math.abs(actor.x + play.width / 2 - mx);
      if (d < distance) [best, distance] = [k, d];
    });
    if (best >= 0 && distance < 6 * grid.cw) return best;
  }
  if (table && my >= table.y0 && mx >= table.x0 && mx <= table.x1) {
    const row = Math.floor((my - table.y0) / grid.ch);
    if (row >= 0 && row < table.count) return table.first + row;
    const { ended } = geometry;
    const endedRow = ended ? Math.floor((my - ended.y0) / grid.ch) : -1;
    if (ended && endedRow >= 0 && endedRow < ended.rows) return count + ended.first + endedRow;
  }
  return null;
}

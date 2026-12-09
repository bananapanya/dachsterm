import { tr } from '../../lib/i18n';
import { drawFooter, drawLog, drawTable } from './drawBottom';
import { drawContext } from './drawContext';
import { drawHeader, drawPlay, type Geometry } from './drawTop';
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

/** Draws one frame and returns where the selectable parts went. */
export function render(
  grid: Grid,
  scene: Scene,
  selected: number,
  dt: number,
  nowMs: number,
  paused: boolean,
): Geometry {
  const geometry: Geometry = {};
  const p = grid.palette;
  const { g, cw, ch } = grid;
  grid.clear();
  const layout = layoutOf(grid.cols, grid.rows, scene.actors.length);
  if (layout.header) drawHeader(grid, scene, nowMs, dt, paused);
  let mark = 0;
  const frame = (zone: Zone, title: string, note?: string) =>
    grid.box(zone.x, zone.y, zone.w, zone.h, title, '¹²³⁴⁵'[mark++], note);
  const { play, context, timeline, sessions, log } = layout;
  if (play) {
    const working = scene.actors.filter((a) => busy(poseOf(a.session, nowMs))).length;
    frame(
      play,
      tr('agentMonitor.zonePlay'),
      tr('agentMonitor.playNote', { busy: working, count: scene.actors.length }),
    );
    // A short or narrow zone cuts what would leave its border: a hat, a neighbor's name.
    g.save();
    g.beginPath();
    g.rect((play.x + 0.5) * cw, (play.y + 0.5) * ch, (play.w - 1) * cw, (play.h - 1) * ch);
    g.clip();
    drawPlay(grid, scene, selected, inside(play, 0), dt, nowMs, geometry);
    g.restore();
  }
  if (context) {
    frame(context, tr('agentMonitor.zoneContext'));
    const area = inside(context, 1);
    drawContext(grid, scene, selected, area, nowMs, geometry);
    // Without the play zone, the context zone says that nothing runs.
    if (!play && !scene.actors.length && area[3] > 0) {
      const text = tr('agentMonitor.empty');
      const x = area[0] + Math.max(0, (area[2] - cellLength(text)) >> 1);
      grid.text(x, area[1] + ((area[3] - 1) >> 1), text, p.dim, area[2]);
    }
  }
  if (timeline) {
    frame(timeline, tr('agentMonitor.zoneTimeline'));
    drawTimeline(grid, scene, inside(timeline, 1), nowMs, timeline.waveRows);
  }
  if (sessions) {
    frame(sessions, tr('agentMonitor.zoneSessions'));
    drawTable(grid, scene, selected, inside(sessions, 1), nowMs, geometry);
  }
  if (log) {
    frame(log, tr('agentMonitor.zoneLog'));
    drawLog(grid, scene, inside(log, 1));
  }
  if (layout.footer) drawFooter(grid, scene, grid.rows - 1);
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
    if (k >= 0 && k < count) return k;
  }
  if (play && my >= play.y0 && my <= play.y1 && mx >= play.x0 && mx <= play.x1) {
    let best = -1;
    let distance = Infinity;
    scene.actors.forEach((actor, k) => {
      if (actor.x === null) return;
      const d = Math.abs(actor.x + 4.5 * grid.cw - mx);
      if (d < distance) [best, distance] = [k, d];
    });
    if (best >= 0 && distance < 6 * grid.cw) return best;
  }
  if (table && my >= table.y0 && mx >= table.x0 && mx <= table.x1) {
    const row = Math.floor((my - table.y0) / grid.ch);
    if (row >= 0 && row < count) return row;
    const { ended } = geometry;
    const endedRow = ended ? Math.floor((my - ended.y0) / grid.ch) : -1;
    if (ended && endedRow >= 0 && endedRow < ended.rows) return count + ended.first + endedRow;
  }
  return null;
}

import { tr } from '../../lib/i18n';
import { drawFooter, drawLog, drawTable, drawTokens } from './drawBottom';
import { drawFill, drawHeader, drawPlay, type Geometry } from './drawTop';
import { cellLength } from './format';
import type { Grid } from './grid';
import { busy, poseOf, type Scene } from './scene';
import { drawTimeline, timelineRows } from './timeline';

export const MIN_COLS = 72;
export const MIN_ROWS = 26;
const PLAY_ROWS = 9;
/** Narrower than this, the log and token graph give their room to the table. */
const SIDE_COLS = 110;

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
  const { cols, rows } = grid;
  grid.clear();
  if (cols < MIN_COLS || rows < MIN_ROWS) {
    const first = tr('agentMonitor.tooSmall');
    const second = tr('agentMonitor.tooSmallSize', {
      cols,
      rows,
      needCols: MIN_COLS,
      needRows: MIN_ROWS,
    });
    grid.text(Math.max(0, (cols - cellLength(first)) >> 1), (rows >> 1) - 1, first, p.warning);
    grid.text(Math.max(0, (cols - cellLength(second)) >> 1), rows >> 1, second, p.dim);
    return geometry;
  }
  drawHeader(grid, scene, nowMs, dt, paused);
  let y = 1;
  const working = scene.actors.filter((a) => busy(poseOf(a.session, nowMs))).length;
  grid.box(
    0,
    y,
    cols,
    PLAY_ROWS,
    tr('agentMonitor.zonePlay'),
    '¹',
    tr('agentMonitor.playNote', { busy: working, count: scene.actors.length }),
  );
  drawPlay(grid, scene, selected, [1, y + 1, cols - 2, PLAY_ROWS - 2], dt, nowMs, geometry);
  y += PLAY_ROWS;
  let rest = rows - 1 - y;
  // The timeline only where the sessions below keep room for their rows and detail.
  const lineRows = timelineRows(scene.actors.length) + 2;
  const timeline = scene.actors.length > 0 && rest - lineRows >= 26;
  if (timeline) rest -= lineRows;
  const fillRows = Math.max(10, Math.round(rest * 0.45));
  grid.box(0, y, cols, fillRows, tr('agentMonitor.zoneFill'), '²', tr('agentMonitor.fillNote'));
  drawFill(grid, scene, selected, [2, y + 1, cols - 4, fillRows - 2], geometry);
  y += fillRows;
  let mark = 3;
  const next = () => '¹²³⁴⁵⁶'[mark++ - 1];
  if (timeline) {
    grid.box(0, y, cols, lineRows, tr('agentMonitor.zoneTimeline'), next());
    drawTimeline(grid, scene, [2, y + 1, cols - 4, lineRows - 2], nowMs);
    y += lineRows;
  }
  const bottom = rows - 1 - y;
  const side = cols >= SIDE_COLS;
  const left = side ? Math.max(70, Math.round(cols * 0.56)) : cols;
  grid.box(0, y, left, bottom, tr('agentMonitor.zoneSessions'), next());
  drawTable(grid, scene, selected, [2, y + 1, left - 4, bottom - 2], nowMs, geometry);
  if (side) {
    const right = cols - left;
    const logRows = Math.max(4, Math.ceil(bottom * 0.58));
    grid.box(left, y, right, logRows, tr('agentMonitor.zoneLog'), next());
    drawLog(grid, scene, [left + 2, y + 1, right - 4, logRows - 2]);
    if (bottom - logRows >= 4) {
      grid.box(
        left,
        y + logRows,
        right,
        bottom - logRows,
        tr('agentMonitor.zoneTokens'),
        next(),
        tr('agentMonitor.tokensNote'),
      );
      drawTokens(grid, scene, [left + 2, y + logRows + 1, right - 4, bottom - logRows - 2]);
    }
  }
  drawFooter(grid, scene, rows - 1);
  return geometry;
}

/** The session under a click, by the column of the fill zone, the nearest character or the table row. */
export function pick(
  geometry: Geometry,
  scene: Scene,
  grid: Grid,
  mx: number,
  my: number,
): number | null {
  const count = scene.actors.length;
  const { fill, play, table } = geometry;
  if (fill && my >= fill.y0 && my <= fill.y1) {
    const k = Math.floor((mx - fill.x0) / fill.slot);
    if (k >= 0 && k < count) return k;
  }
  if (play && my >= play.y0 && my <= play.y1) {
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
  }
  return null;
}

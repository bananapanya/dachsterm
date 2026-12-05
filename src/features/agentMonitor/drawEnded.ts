import { tr } from '../../lib/i18n';
import { endedName } from './ended';
import { machineName, type Geometry } from './drawTop';
import { clipCells, clockTime, formatSpan, programName } from './format';
import type { Grid } from './grid';
import type { EndedView, MachineView } from './types';

type Column = { key: string; width: number };

/** Rows the ended sessions get: at most half of what the table leaves, with their heading. */
export function endedRows(count: number, room: number) {
  const rows = Math.min(count, Math.max(0, Math.floor(room / 2) - 1));
  return rows ? rows + 1 : 0;
}

/**
 * The ended sessions as dim rows under the running ones, in the table's columns, scrolled so the
 * selected one shows. `selected` counts among the ended sessions; -1 when a running one is.
 * Returns the rows used.
 */
export function drawEnded(
  grid: Grid,
  ended: readonly EndedView[],
  machines: ReadonlyMap<string, MachineView>,
  columns: readonly Column[],
  selected: number,
  area: number[],
  nowMs: number,
  geometry: Geometry,
) {
  const [x, y, w, h] = area;
  const p = grid.palette;
  const used = endedRows(ended.length, h);
  if (!used) return 0;
  const rows = used - 1;
  grid.text(x, y, `── ${tr('agentMonitor.endedHeading')}`, p.faint, w);
  const first = Math.max(0, Math.min(ended.length - rows, selected - rows + 1));
  geometry.ended = { y0: (y + 1) * grid.ch, first, rows };
  ended.slice(first, first + rows).forEach((e, k) => {
    const ry = y + 1 + k;
    const chosen = first + k === selected;
    if (chosen) grid.band(x - 1, ry, w + 2, 1, p.selection);
    let cx = x;
    for (const c of columns) {
      const max = c.width - 1;
      if (c.key === 'context') {
        drawFacts(grid, e, cx, ry, w - (cx - x));
        break;
      }
      if (c.key === 'number') grid.text(cx, ry, '·', p.faint);
      if (c.key === 'host') grid.text(cx, ry, machineName(machines.get(e.machine)), p.dim, max);
      if (c.key === 'session')
        grid.text(cx, ry, clipCells(endedName(e), max), chosen ? p.title : p.dim, max);
      if (c.key === 'state') {
        const ago = tr('agentMonitor.endedAgo', { span: formatSpan((nowMs - e.modified) / 1000) });
        grid.text(cx, ry, ago, p.dim, max);
      }
      cx += c.width;
    }
  });
  return used;
}

/** A missing folder first, then the branch and the first request. */
function drawFacts(grid: Grid, e: EndedView, x: number, y: number, w: number) {
  const p = grid.palette;
  let cx = x;
  if (e.folderExists === false)
    cx = grid.text(cx, y, tr('agentMonitor.endedFolderGone'), p.warning, w) + 1;
  const words = [programName(e.program), e.gitBranch && `⎇ ${e.gitBranch}`, e.firstPrompt]
    .filter(Boolean)
    .join('  ');
  grid.text(cx, y, words, p.dim, w - (cx - x));
}

/** The selected ended session under the table: its folder, branch, last write and first request. */
export function drawEndedDetail(grid: Grid, e: EndedView, area: number[], nowMs: number) {
  const [x, y0, w, h] = area;
  const p = grid.palette;
  const end = y0 + h;
  let y = y0;
  if (y >= end) return;
  grid.band(x, y, w, 1, p.background);
  grid.g.fillStyle = p.faint;
  grid.g.fillRect(x * grid.cw, y * grid.ch + grid.ch / 2, w * grid.cw, 1);
  grid.text(x + 1, y, ` ${endedName(e)} `, p.title);
  y++;
  const lines: [string, string][] = [
    [e.cwd, e.folderExists === false ? p.warning : p.text],
    [
      [
        programName(e.program),
        e.gitBranch && `⎇ ${e.gitBranch}`,
        tr('agentMonitor.endedWritten', { time: clockTime(e.modified) }),
        tr('agentMonitor.endedAgo', { span: formatSpan((nowMs - e.modified) / 1000) }),
      ]
        .filter(Boolean)
        .join('  '),
      p.dim,
    ],
    [e.firstPrompt ? `› ${e.firstPrompt}` : '', p.text],
    [tr('agentMonitor.endedHint'), p.dim],
  ];
  for (const [text, color] of lines) {
    if (y >= end) return;
    if (!text) continue;
    grid.text(x, y, text, color, w);
    y++;
  }
}

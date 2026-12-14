import type { IBuffer, IBufferCell, IBufferLine } from '@xterm/xterm';

/** Printable ASCII has a one-to-one mapping. Other rows also track each UTF-16 unit's cell. */
type Columns = { col: Uint16Array; width: Uint8Array };
export type LineCells = { row: number; start: number; end: number; columns?: Columns }[];
/** The first physical row relative to the scan, even for an empty logical line. */
export type LogicalLine = { row: number; text: string; cells: LineCells };
/** A run of cells on one row, the shape an xterm decoration takes. */
export type CellSpan = { row: number; x: number; width: number };

type BufferLike = Pick<IBuffer, 'getLine' | 'getNullCell'>;
const plainAscii = /^[\x20-\x7e]*$/;

function readRow(line: IBufferLine, cell: IBufferCell): { text: string; columns?: Columns } {
  const plain = line.translateToString(false);
  if (plain.length === line.length && plainAscii.test(plain)) return { text: plain };
  // A standalone zero-width mark can appear in translateToString without occupying a cell.
  // Build both the string and the offsets from the same visible cells.
  let text = '';
  const col: number[] = [];
  const width: number[] = [];
  for (let x = 0; x < line.length; x++) {
    const current = line.getCell(x, cell);
    if (!current) break;
    const size = current.getWidth();
    // The second cell of a wide character carries nothing of its own.
    if (size === 0) continue;
    const chars = current.getChars() || ' ';
    text += chars;
    for (let i = 0; i < chars.length; i++) {
      col.push(x);
      width.push(size);
    }
  }
  return { text, columns: { col: Uint16Array.from(col), width: Uint8Array.from(width) } };
}

/**
 * The logical lines from `first` to `last` (buffer rows, inclusive), joining rows the terminal
 * wrapped. `first` must start a logical line. Trailing blanks are dropped, as a copy would.
 */
export function logicalLines(buffer: BufferLike, first: number, last: number): LogicalLine[] {
  const cell = buffer.getNullCell();
  const lines: LogicalLine[] = [];
  let text = '';
  let cells: LineCells = [];
  const flush = () => {
    if (!cells.length) return;
    const row = cells[0].row;
    let end = text.length;
    while (end > 0 && text[end - 1] === ' ') end--;
    while (cells.length && cells[cells.length - 1].start >= end) cells.pop();
    if (cells.length) cells[cells.length - 1].end = end;
    lines.push({ row, text: text.slice(0, end), cells });
    text = '';
    cells = [];
  };
  for (let y = first; y <= last; y++) {
    const line = buffer.getLine(y);
    if (!line) break;
    if (!line.isWrapped) flush();
    const { text: part, columns } = readRow(line, cell);
    const start = text.length;
    text += part;
    cells.push({ row: y - first, start, end: text.length, columns });
  }
  flush();
  return lines;
}

/** The first row of the logical line that holds `row`, within the scan budget. */
export function logicalStart(buffer: Pick<IBuffer, 'getLine'>, row: number, lowerBound = 0) {
  let y = row;
  while (y > lowerBound && buffer.getLine(y)?.isWrapped) y--;
  return y;
}

/** A match's cells, one span per row it covers. */
export function matchSpans(cells: LineCells, start: number, end: number): CellSpan[] {
  const spans: CellSpan[] = [];
  if (start >= end) return spans;
  // A long wrapped line can have many matches. Skip rows preceding this match in one search.
  let low = 0;
  let high = cells.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (cells[mid].end <= start) low = mid + 1;
    else high = mid;
  }
  for (let i = low; i < cells.length && cells[i].start < end; i++) {
    const { row, start: offset, end: limit, columns } = cells[i];
    const first = Math.max(start, offset) - offset;
    const last = Math.min(end, limit) - offset - 1;
    const x = columns ? columns.col[first] : first;
    const right = columns ? columns.col[last] + columns.width[last] : last + 1;
    spans.push({ row, x, width: right - x });
  }
  return spans;
}

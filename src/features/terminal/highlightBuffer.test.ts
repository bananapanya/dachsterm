import { afterEach, expect, it, vi } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { logicalLines, logicalStart, matchSpans } from './highlightBuffer';

const terminals: Terminal[] = [];
afterEach(() => terminals.splice(0).forEach((terminal) => terminal.dispose()));

async function output(text: string) {
  const terminal = new Terminal({ cols: 10, rows: 8, allowProposedApi: true });
  terminals.push(terminal);
  await new Promise<void>((resolve) => terminal.write(text, resolve));
  return terminal.buffer.active;
}

it('maps ASCII matches across wraps without reading individual cells', async () => {
  const buffer = await output('skip\r\n01234567  ABCDEFGHIJtail\r\n\r\nend');
  const line = buffer.getLine(1)!;
  const getCell = vi.spyOn(line, 'getCell');
  const lines = logicalLines(
    {
      getLine: (y) => (y === 1 ? line : buffer.getLine(y)),
      getNullCell: () => buffer.getNullCell(),
    },
    1,
    5,
  );
  expect(getCell).not.toHaveBeenCalled();
  expect(lines.map(({ row, text }) => [row, text])).toEqual([
    [0, '01234567  ABCDEFGHIJtail'],
    [3, ''],
    [4, 'end'],
  ]);
  expect(matchSpans(lines[0].cells, 7, 22)).toEqual([
    { row: 0, x: 7, width: 3 },
    { row: 1, x: 0, width: 10 },
    { row: 2, x: 0, width: 2 },
  ]);
  expect(matchSpans(lines[0].cells, 10, 20)).toEqual([{ row: 1, x: 0, width: 10 }]);
  expect(matchSpans(lines[0].cells, 20, 20)).toEqual([]);
  expect(matchSpans(lines[1].cells, 0, 1)).toEqual([]);
  expect(matchSpans(lines[2].cells, 2, 3)).toEqual([{ row: 4, x: 2, width: 1 }]);
});

it('maps UTF-16 offsets to whole wide, surrogate and combining cells', async () => {
  const buffer = await output('a한글😀e\u0301Z\r\n0123456789가나다z');
  const [mixed, wrapped] = logicalLines(buffer, 0, 2);
  expect(mixed.text).toBe('a한글😀e\u0301Z');
  expect(matchSpans(mixed.cells, 1, 3)).toEqual([{ row: 0, x: 1, width: 4 }]);
  expect(matchSpans(mixed.cells, 4, 5)).toEqual([{ row: 0, x: 5, width: 1 }]);
  expect(matchSpans(mixed.cells, 6, 7)).toEqual([{ row: 0, x: 6, width: 1 }]);
  expect(matchSpans(mixed.cells, 3, 8)).toEqual([{ row: 0, x: 5, width: 3 }]);
  expect(wrapped.text).toBe('0123456789가나다z');
  expect(matchSpans(wrapped.cells, 9, 12)).toEqual([
    { row: 1, x: 9, width: 1 },
    { row: 2, x: 0, width: 4 },
  ]);
});

it('keeps a standalone zero-width mark from shifting the visible text', async () => {
  const buffer = await output('\u0301abc');
  const [line] = logicalLines(buffer, 0, 0);
  expect(line.text).toBe('abc');
  expect(matchSpans(line.cells, 0, 3)).toEqual([{ row: 0, x: 1, width: 3 }]);
});

it('trims only trailing spaces, including entire wrapped rows of padding', async () => {
  const buffer = await output('a\u00a0' + ' '.repeat(22));
  const [line] = logicalLines(buffer, 0, 2);
  expect(line.text).toBe('a\u00a0');
  expect(matchSpans(line.cells, 1, 24)).toEqual([{ row: 0, x: 1, width: 1 }]);
  expect(matchSpans(line.cells, 2, 24)).toEqual([]);
  expect(logicalLines(buffer, 2, 1)).toEqual([]);
});

it('stops looking for the start of a wrapped line at the scan limit', async () => {
  const buffer = await output('skip\r\n' + 'x'.repeat(55));
  expect(logicalStart(buffer, 6)).toBe(1);
  const getLine = vi.fn((row: number) => buffer.getLine(row));
  expect(logicalStart({ getLine }, 6, 4)).toBe(4);
  expect(getLine.mock.calls.flat()).toEqual([6, 5]);
});

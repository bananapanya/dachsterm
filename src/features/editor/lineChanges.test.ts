import { describe, expect, it } from 'vitest';
import type { DiffChange } from './editorTypes';
import type { DiffSide, GitFileDiff } from './gitFileDiff';
import {
  changeAt,
  changeChoice,
  changeLine,
  comparable,
  kindOf,
  lineChanges,
  markOf,
  nextChange,
  previousChange,
  removedLines,
  sameLines,
  splitLines,
} from './lineChanges';

const changesOf = (base: string, now: string, budget?: number) =>
  lineChanges(splitLines(base), splitLines(now), budget);
const at = (
  originalStart: number,
  originalEnd: number,
  modifiedStart: number,
  modifiedEnd: number,
) => ({ originalStart, originalEnd, modifiedStart, modifiedEnd }) satisfies DiffChange;

/** Applies the changes to `base` and returns what they make, to check them against `now`. */
function replay(base: string[], now: string[], changes: DiffChange[]) {
  const out: string[] = [];
  let next = 0;
  for (const c of changes) {
    const until = c.originalEnd === 0 ? c.originalStart : c.originalStart - 1;
    out.push(...base.slice(next, until));
    if (c.modifiedEnd !== 0) out.push(...now.slice(c.modifiedStart - 1, c.modifiedEnd));
    next = c.originalEnd === 0 ? c.originalStart : c.originalEnd;
  }
  return [...out, ...base.slice(next)];
}

describe('line changes against Git', () => {
  it('finds nothing in the same text', () => {
    expect(changesOf('a\nb\n', 'a\nb\n')).toEqual([]);
  });

  it('reports added lines with the line before them on the old side', () => {
    const changes = changesOf('a\nb\n', 'a\nx\ny\nb\n');
    expect(changes).toEqual([at(1, 0, 2, 3)]);
    expect(kindOf(changes[0])).toBe('added');
    expect(markOf(changes[0])).toEqual({ kind: 'added', from: 2, to: 3 });
  });

  it('reports a changed line as modified and removed lines at the line they followed', () => {
    expect(changesOf('a\nb\nc\nd\n', 'a\nB\nc\nd\n')).toEqual([at(2, 2, 2, 2)]);
    const removed = changesOf('a\nb\nc\nd\n', 'a\nd\n');
    expect(removed).toEqual([at(2, 3, 1, 0)]);
    expect(kindOf(removed[0])).toBe('deleted');
    expect(markOf(removed[0])).toEqual({ kind: 'deleted', from: 1, to: 1 });
    // Removed from the top: before line 1, still shown on line 1.
    const top = changesOf('a\nb\n', 'b\n');
    expect(top).toEqual([at(1, 1, 0, 0)]);
    expect(markOf(top[0])).toEqual({ kind: 'deleted', from: 0, to: 0 });
    expect(changeLine(top[0])).toBe(1);
  });

  it('keeps separate changes apart', () => {
    const base = 'a\nb\nc\nd\ne\nf\ng\n';
    const now = 'a\nB\nc\nd\ne\nG\ng\nh\n';
    const changes = changesOf(base, now);
    expect(changes).toEqual([at(2, 2, 2, 2), at(6, 6, 6, 6), at(7, 0, 8, 8)]);
    expect(replay(splitLines(base), splitLines(now), changes)).toEqual(splitLines(now));
  });

  it('handles the end of the file, with and without its last line break', () => {
    // The editor shows a file ending in a line break with one more, empty, line.
    expect(changesOf('a\nb', 'a\nb\n')).toEqual([at(2, 0, 3, 3)]);
    expect(changesOf('a\nb\n', 'a\nb')).toEqual([at(3, 3, 2, 0)]);
    expect(changesOf('a\nb\n', 'a\nb\nc\n')).toEqual([at(2, 0, 3, 3)]);
  });

  it('reads CRLF and lone CR as line ends, as the editor does', () => {
    expect(splitLines('a\r\nb\rc\nd')).toEqual(['a', 'b', 'c', 'd']);
    expect(changesOf('a\r\nb\r\n', 'a\nb\n')).toEqual([]);
    expect(changesOf('a\r\nb\r\n', 'a\nB\n')).toEqual([at(2, 2, 2, 2)]);
  });

  it('compares with an empty file both ways', () => {
    expect(splitLines('')).toEqual(['']);
    expect(changesOf('', '')).toEqual([]);
    expect(changesOf('', 'a\nb')).toEqual([at(1, 1, 1, 2)]);
    expect(changesOf('a\nb', '')).toEqual([at(1, 2, 1, 1)]);
  });

  it('makes text the changes replay to, line for line', () => {
    const base = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n'.split('\n');
    const now = 'zero\none\n2\nthree\nfive\nsix!\nseven\neight\n'.split('\n');
    const changes = lineChanges(base, now);
    expect(replay(base, now, changes)).toEqual(now);
    expect(changes.map(kindOf)).toEqual(['added', 'modified', 'deleted', 'modified', 'added']);
  });

  it('gives up on detail past its budget and reports the middle as one change', () => {
    const base = Array.from({ length: 400 }, (_, i) => `a${i}`);
    const now = ['head', ...Array.from({ length: 400 }, (_, i) => `b${i}`), 'tail'];
    base.unshift('head');
    base.push('tail');
    expect(lineChanges(base, now, 100)).toEqual([at(2, 401, 2, 401)]);
    const changes = lineChanges(base, now);
    expect(replay(base, now, changes)).toEqual(now);
  });

  it('turns a change into the lines git_apply takes on each side', () => {
    expect(changeChoice(at(2, 3, 2, 4))).toEqual({ old: [[2, 3]], new: [[2, 4]] });
    expect(changeChoice(at(1, 0, 2, 3))).toEqual({ old: [], new: [[2, 3]] });
    expect(changeChoice(at(2, 3, 1, 0))).toEqual({ old: [[2, 3]], new: [] });
    expect(removedLines(['a', 'b', 'c', 'd'], at(2, 3, 1, 0))).toEqual(['b', 'c']);
    expect(removedLines(['a'], at(1, 0, 2, 3))).toEqual([]);
  });
});

describe('moving between changes', () => {
  // Lines 2-3 added, line 6 changed, lines removed after line 9.
  const changes = [at(1, 0, 2, 3), at(4, 4, 6, 6), at(8, 9, 9, 0)];

  it('finds the change shown on a line', () => {
    expect(changeAt(changes, 1)).toBe(-1);
    expect(changeAt(changes, 3)).toBe(0);
    expect(changeAt(changes, 6)).toBe(1);
    expect(changeAt(changes, 9)).toBe(2);
    expect(changeAt([at(1, 1, 0, 0)], 1)).toBe(0);
  });

  it('goes to the next change after the line, then back to the first', () => {
    expect(nextChange(changes, 1)).toBe(0);
    expect(nextChange(changes, 2)).toBe(1);
    expect(nextChange(changes, 6)).toBe(2);
    expect(nextChange(changes, 9)).toBe(0);
    expect(nextChange([], 1)).toBe(-1);
  });

  it('goes to the change before the line, then round to the last', () => {
    expect(previousChange(changes, 20)).toBe(2);
    expect(previousChange(changes, 9)).toBe(1);
    expect(previousChange(changes, 6)).toBe(0);
    expect(previousChange(changes, 3)).toBe(2);
    expect(previousChange([], 1)).toBe(-1);
  });
});

describe('what the tab can be compared with', () => {
  const text = (value: string, extra: Partial<Extract<DiffSide, { kind: 'text' }>> = {}) =>
    ({ kind: 'text', text: value, encoding: 'utf-8', lossy: false, hash: 'h', ...extra }) as const;
  const diff = (original: DiffSide, modified: DiffSide): GitFileDiff => ({ original, modified });

  it('takes both sides as lines when both are text read as the tab was', () => {
    expect(comparable(diff(text('a\n'), text('a\r\nb')), 'utf-8')).toEqual({
      base: ['a', ''],
      disk: ['a', 'b'],
    });
  });

  it('has nothing to compare for a file Git does not hold, binary, large or unreadable', () => {
    expect(comparable(diff({ kind: 'absent' }, text('a')), 'utf-8')).toBeNull();
    expect(comparable(diff({ kind: 'binary', format: 'PNG' }, text('a')), 'utf-8')).toBeNull();
    expect(comparable(diff(text('a'), { kind: 'tooLarge' }), 'utf-8')).toBeNull();
    expect(comparable(diff(text('a', { lossy: true }), text('a')), 'utf-8')).toBeNull();
    expect(comparable(diff(text('a'), text('a')), 'euc-kr')).toBeNull();
  });

  it('compares lines exactly', () => {
    expect(sameLines(['a', ''], ['a', ''])).toBe(true);
    expect(sameLines(['a'], ['a', ''])).toBe(false);
    expect(sameLines(['a'], ['b'])).toBe(false);
  });
});

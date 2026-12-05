import type { ChangeMark } from '../../lib/editorLines';
import type { DiffChange } from './editorTypes';
import type { GitFileDiff } from './gitFileDiff';
import type { LineChoice } from './gitLines';

/**
 * The changed lines of a file tab against what Git holds (GV.2), worked out in the window so that
 * typing never runs Git. Changes have the shape the diff editor reports (`DiffChange`), so the
 * same line numbers go to `git_apply` as from the diff tab.
 */

/** As the editor splits text: a lone CR also ends a line. */
export const splitLines = (text: string) => text.split(/\r\n|\r|\n/);

/** Steps of the comparison before it gives up on detail and reports the middle as one change. */
export const MAX_WORK = 2_000_000;

/**
 * The lines both sides share, in order, as `[base, now]` indexes: Myers' shortest edit script.
 * Null when that takes more than `budget` steps, as with a large file rewritten throughout.
 */
function common(a: readonly string[], b: readonly string[], budget: number) {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  // `trace[d]` holds `v` for k in -d-1..d+1 as it was before step d.
  const trace: Int32Array[] = [];
  let work = 0;
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]);
      let x = down ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
        work++;
      }
      v[offset + k] = x;
      work++;
      if (x >= n && y >= m) return backtrack(trace, d, n, m);
    }
    if (work > budget) return null;
  }
  return null;
}

function backtrack(trace: Int32Array[], last: number, n: number, m: number) {
  const pairs: [number, number][] = [];
  let x = n;
  let y = m;
  for (let d = last; d > 0; d--) {
    const before = trace[d];
    const at = (k: number) => before[k + d + 1];
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const fromK = down ? k + 1 : k - 1;
    const fromX = at(fromK);
    const snakeX = down ? fromX : fromX + 1;
    while (x > snakeX) {
      x--;
      y--;
      pairs.push([x, y]);
    }
    x = fromX;
    y = fromX - fromK;
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    pairs.push([x, y]);
  }
  return pairs.reverse();
}

/** One side's part of a change: lines `from + 1`..`to`, or the line it follows when it has none. */
const side = (from: number, to: number) =>
  to > from ? { start: from + 1, end: to } : { start: from, end: 0 };

const change = (fromA: number, toA: number, fromB: number, toB: number): DiffChange => {
  const original = side(fromA, toA);
  const modified = side(fromB, toB);
  return {
    originalStart: original.start,
    originalEnd: original.end,
    modifiedStart: modified.start,
    modifiedEnd: modified.end,
  };
};

/** The changes from `base` to `now`, both as lines. */
export function lineChanges(
  base: readonly string[],
  now: readonly string[],
  budget = MAX_WORK,
): DiffChange[] {
  let start = 0;
  const shorter = Math.min(base.length, now.length);
  while (start < shorter && base[start] === now[start]) start++;
  let endA = base.length;
  let endB = now.length;
  while (endA > start && endB > start && base[endA - 1] === now[endB - 1]) {
    endA--;
    endB--;
  }
  if (endA === start && endB === start) return [];
  const a = base.slice(start, endA);
  const b = now.slice(start, endB);
  const shared = a.length && b.length ? common(a, b, budget) : [];
  if (!shared) return [change(start, endA, start, endB)];
  const changes: DiffChange[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...shared, [a.length, b.length] as const]) {
    if (x > i || y > j) changes.push(change(start + i, start + x, start + j, start + y));
    i = x + 1;
    j = y + 1;
  }
  return changes;
}

export type ChangeKind = ChangeMark['kind'];

export const kindOf = (c: DiffChange): ChangeKind =>
  c.originalEnd === 0 ? 'added' : c.modifiedEnd === 0 ? 'deleted' : 'modified';

/** Where the editor shows a change: its lines now, or the line removed ones followed. */
export const markOf = (c: DiffChange): ChangeMark =>
  c.modifiedEnd === 0
    ? { kind: 'deleted', from: c.modifiedStart, to: c.modifiedStart }
    : { kind: kindOf(c), from: c.modifiedStart, to: c.modifiedEnd };

/** The lines a change is shown on: removed lines at the line they followed, or line 1. */
const shownRange = (c: DiffChange) => {
  const { from, to } = markOf(c);
  return { first: Math.max(1, from), last: Math.max(1, to) };
};

/** The first line the editor shows a change on. */
export const changeLine = (c: DiffChange) => shownRange(c).first;

/** The change shown on `line`, as an index, or -1. */
export const changeAt = (changes: readonly DiffChange[], line: number) =>
  changes.findIndex((c) => {
    const { first, last } = shownRange(c);
    return first <= line && line <= last;
  });

/** The first change after `line`, or the first of all past the last one. -1 when there are none. */
export function nextChange(changes: readonly DiffChange[], line: number) {
  if (!changes.length) return -1;
  const next = changes.findIndex((c) => shownRange(c).first > line);
  return next < 0 ? 0 : next;
}

/** The last change before `line`, or the last of all before the first one. */
export function previousChange(changes: readonly DiffChange[], line: number) {
  if (!changes.length) return -1;
  let before = changes.length - 1;
  while (before >= 0 && shownRange(changes[before]).last >= line) before--;
  return before < 0 ? changes.length - 1 : before;
}

/** All of one change, for `git_apply`: its lines on the index side and on the file's. */
export const changeChoice = (c: DiffChange): LineChoice => ({
  old: c.originalEnd === 0 ? [] : [[c.originalStart, c.originalEnd]],
  new: c.modifiedEnd === 0 ? [] : [[c.modifiedStart, c.modifiedEnd]],
});

/** The lines of `base` a change removes or replaces. */
export const removedLines = (base: readonly string[], c: DiffChange) =>
  c.originalEnd === 0 ? [] : base.slice(c.originalStart - 1, c.originalEnd);

export const sameLines = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((line, i) => line === b[i]);

/** Git's copy and the saved file as lines, or null when the tab's text cannot be compared to them:
 * a side that is not text Git holds, a byte no text has, or the tab read with another encoding. */
export function comparable(diff: GitFileDiff, encoding: string) {
  const { original, modified } = diff;
  if (original.kind !== 'text' || modified.kind !== 'text') return null;
  if (original.lossy || modified.lossy || modified.encoding !== encoding) return null;
  return { base: splitLines(original.text), disk: splitLines(modified.text) };
}

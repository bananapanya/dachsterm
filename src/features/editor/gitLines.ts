import { tr } from '../../lib/i18n';
import { notifyGitChange } from '../../lib/gitChanges';
import { call } from '../../lib/ipc';
import type { Source } from '../../lib/source';
import type { DiffChange, DiffPick } from './editorTypes';
import type { DiffCompare, DiffSide, GitFileDiff } from './gitFileDiff';

/**
 * Staging, unstaging and discarding chosen lines (GV.1). The backend picks those lines out of
 * Git's own diff of the file and applies them with `git apply` (`git_apply/lines.rs`); this side
 * only says which lines, by their numbers on the two sides the user saw.
 */
export type LineOp = 'stage' | 'unstage' | 'discard';
/** Lines `from..to`, from 1 and inclusive. */
export type LineRange = [number, number];
/** Lines on the diff's left (`old`) and right (`new`) sides. */
export type LineChoice = { old: LineRange[]; new: LineRange[] };

export type GitLinesRequest = {
  source: Source;
  /** The repository root. */
  root: string;
  /** Relative to the root. */
  path: string;
  /** HEAD's name of a staged rename, for `unstage`. */
  oldPath: string | null;
  op: LineOp;
  /** For `stage` of an untracked file. */
  untracked: boolean;
  choice: LineChoice;
  /** The hashes of the two sides the lines were chosen on, null for a side without the file. */
  seen: { original: string | null; modified: string | null };
};

export type GitLinesFailure =
  | 'noGit'
  | 'timeout'
  | 'tooLarge'
  | 'changed'
  | 'binary'
  | 'filtered'
  | 'lineEndings'
  | 'unsupported'
  | 'noLines'
  | 'git';
export type GitLinesResult =
  | { kind: 'done'; commands: string[] }
  | { kind: 'failed'; commands: string[]; reason: GitLinesFailure; detail: string };

/** What each diff tab can do with its lines. A commit's diff is history and has none. */
export function lineOps(compare: DiffCompare): LineOp[] {
  if (compare.kind === 'indexWorktree') return ['stage', 'discard'];
  if (compare.kind === 'headIndex') return ['unstage'];
  if (compare.kind === 'untracked') return ['stage'];
  return [];
}

const merged = (ranges: LineRange[]) => {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: LineRange[] = [];
  for (const [from, to] of sorted) {
    const last = out.at(-1);
    if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
};

/** The change's lines on one side, or none when that side has no lines of it. */
const sideRange = (start: number, end: number): LineRange[] => (end === 0 ? [] : [[start, end]]);

/**
 * The lines to act on. With a selection, its lines on the side it is on, and a change that has
 * no lines on that side (lines only added, or only removed) when the selection takes the line
 * before or after where it sits. Without one, the whole change at the cursor. Null when there is
 * no change there.
 */
export function chooseLines(pick: DiffPick, changes: DiffChange[]): LineChoice | null {
  const original = pick.side === 'original';
  const own = (c: DiffChange) =>
    original
      ? sideRange(c.originalStart, c.originalEnd)
      : sideRange(c.modifiedStart, c.modifiedEnd);
  const anchor = (c: DiffChange) => (original ? c.originalStart : c.modifiedStart);
  /** A change with no lines on this side, by where it sits. */
  const elsewhere = changes.filter((c) => own(c).length === 0);
  const whole = (c: DiffChange): LineChoice => ({
    old: sideRange(c.originalStart, c.originalEnd),
    new: sideRange(c.modifiedStart, c.modifiedEnd),
  });
  let choice: LineChoice;
  if (pick.selections.length > 0) {
    const ranges = merged(pick.selections.map((s): LineRange => [s.start, s.end]));
    const touched = elsewhere.filter((c) =>
      ranges.some(([from, to]) => from <= anchor(c) + 1 && to >= Math.max(anchor(c), 1)),
    );
    const others = touched.flatMap((c) => (original ? whole(c).new : whole(c).old));
    choice = original ? { old: ranges, new: others } : { old: others, new: ranges };
  } else {
    const at = pick.cursor;
    const hit =
      changes.find((c) => own(c).some(([from, to]) => from <= at && at <= to)) ??
      elsewhere.find((c) => anchor(c) + 1 === at) ??
      elsewhere.find((c) => anchor(c) === at);
    if (!hit) return null;
    choice = whole(hit);
  }
  return choice.old.length + choice.new.length > 0 ? choice : null;
}

export type LinesBlock = 'notLive' | 'unsaved' | 'lossy' | 'loneCr';

const loneCr = /\r(?!\n)/;

/**
 * Why the tab cannot act on lines now, or null when it can. A lone CR is a line break to the
 * editor but not to Git, so the two would number the lines differently.
 */
export function linesBlock(diff: GitFileDiff, live: boolean, dirty: boolean): LinesBlock | null {
  if (!live) return 'notLive';
  if (dirty) return 'unsaved';
  const texts = [diff.original, diff.modified].flatMap((side) =>
    side.kind === 'text' ? [side] : [],
  );
  if (texts.some((side) => side.lossy)) return 'lossy';
  return texts.some((side) => loneCr.test(side.text)) ? 'loneCr' : null;
}

const hashOf = (side: DiffSide) => (side.kind === 'text' ? side.hash : null);

export const seenOf = (diff: GitFileDiff) => ({
  original: hashOf(diff.original),
  modified: hashOf(diff.modified),
});

/**
 * Applies chosen lines of one file and tells open diffs and the Git view. For any place that
 * shows a file's changes by line: the diff tab now, the file tab's change marks (GV.2) next.
 */
export async function applyGitLines(request: GitLinesRequest) {
  const { source, root, path, oldPath, op, untracked, choice, seen } = request;
  try {
    return await call<GitLinesResult>('git_apply', {
      source,
      root,
      action: {
        kind: 'lines',
        path,
        oldPath,
        op,
        untracked,
        old: choice.old,
        new: choice.new,
        seen,
      },
    });
  } finally {
    notifyGitChange({ kind: 'index', source, root });
    // The Git view reads its list again on a save; a discard changed the working tree as well.
    notifyGitChange({ kind: 'saved', source });
  }
}

export function linesBlockText(block: LinesBlock) {
  switch (block) {
    case 'notLive':
      return tr('editor.gitLines.notLive');
    case 'unsaved':
      return tr('editor.gitLines.unsaved');
    case 'lossy':
      return tr('editor.gitLines.lossy');
    case 'loneCr':
      return tr('editor.gitLines.loneCr');
  }
}

export function linesFailureText(result: Extract<GitLinesResult, { kind: 'failed' }>) {
  const advice: Record<GitLinesFailure, string> = {
    noGit: '',
    timeout: tr('editor.gitLines.timeout'),
    tooLarge: tr('editor.gitLines.tooLarge'),
    changed: tr('editor.gitLines.changed'),
    binary: tr('editor.gitLines.binary'),
    filtered: tr('editor.gitLines.filtered'),
    lineEndings: tr('editor.gitLines.lineEndings'),
    unsupported: tr('editor.gitLines.unsupported'),
    noLines: tr('editor.gitLines.noLines'),
    git: '',
  };
  const parts = [advice[result.reason], result.detail].filter(Boolean);
  return parts.join(' ') || tr('editor.gitLines.failed');
}

import type { DiffCompare, GitDiffTarget } from '../features/editor/gitFileDiff';
import type { CommitFileOrigin } from '../features/git/commitGraphModel';
import type { DiffFile } from '../features/git/gitDiff';
import type { GitRow } from '../features/git/gitViewModel';
import type { TerminalSession } from '../features/terminal/session';

/** What a row of the Git view compares. A conflict has no single other side and opens as a file. */
function compareOf(row: GitRow): DiffCompare | null {
  if (row.group === 'staged') return { kind: 'headIndex' };
  if (row.group === 'changes') return { kind: 'indexWorktree', deleted: row.change === 'deleted' };
  return row.group === 'untracked' ? { kind: 'untracked' } : null;
}

export function diffTargetOf(row: GitRow, root: string): GitDiffTarget | null {
  const compare = compareOf(row);
  if (!compare || !row.readable) return null;
  // A file staged as renamed and then changed has that old name on its row as well, but the index
  // already holds it under the new one.
  const renamedHere = row.group === 'staged' || row.change === 'renamed';
  return { folder: root, path: row.path, oldPath: renamedHere ? row.oldPath : null, compare };
}

/** A file in the commit graph. A name that is not UTF-8 cannot be asked for. */
export function commitDiffTarget(
  file: DiffFile,
  origin: CommitFileOrigin,
  root: string,
): GitDiffTarget | null {
  if (!file.readable) return null;
  return {
    folder: root,
    path: file.path,
    oldPath: file.oldPath,
    compare: { kind: 'commit', hash: origin.hash, parent: origin.parent },
  };
}

/** Two revisions of a file from its history (GV.4); `oldPath` is its name in `left`. */
export function refsDiffTarget(
  file: Pick<DiffFile, 'path' | 'oldPath'>,
  left: string,
  right: string,
  root: string,
): GitDiffTarget {
  return {
    folder: root,
    path: file.path,
    oldPath: file.oldPath,
    compare: { kind: 'refs', left, right },
  };
}

/** An unresolved file's two sides, ours against theirs (GV.8). */
export const stagesDiffTarget = (root: string, path: string): GitDiffTarget => ({
  folder: root,
  path,
  oldPath: null,
  compare: { kind: 'stages' },
});

function sameCompare(a: GitDiffTarget['compare'], b: GitDiffTarget['compare']) {
  if (a.kind === 'commit') return b.kind === 'commit' && a.hash === b.hash;
  if (a.kind === 'refs') return b.kind === 'refs' && a.left === b.left && a.right === b.right;
  return a.kind === b.kind;
}

export const sameDiffTarget = (a: GitDiffTarget, b: GitDiffTarget) =>
  a.folder === b.folder && a.path === b.path && sameCompare(a.compare, b.compare);

type ShowDiff = (session: TerminalSession, diff: GitDiffTarget | null, pinned: boolean) => void;

/** What the Git view, the commit graph and a file's history open in a diff tab. */
export const diffOpeners = (show: ShowDiff) => ({
  /** A Git view row. One with no diff, such as a conflict, opens nothing. */
  openDiff: (session: TerminalSession, row: GitRow, root: string, pinned: boolean) =>
    show(session, diffTargetOf(row, root), pinned),
  openCommitFile: (
    session: TerminalSession,
    file: DiffFile,
    origin: CommitFileOrigin,
    root: string,
    pinned: boolean,
  ) => show(session, commitDiffTarget(file, origin, root), pinned),
  /** One file in two revisions (GV.4), `oldPath` being its name in `left`. */
  openCompare: (
    session: TerminalSession,
    file: Pick<DiffFile, 'path' | 'oldPath'>,
    left: string,
    right: string,
    root: string,
    pinned: boolean,
  ) => show(session, refsDiffTarget(file, left, right, root), pinned),
});

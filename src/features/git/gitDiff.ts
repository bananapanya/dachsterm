import { tr } from '../../lib/i18n';
/** Replies of the diff review commands (DX.6, `git_diff.rs`) and how they read. */
export type DiffBase =
  | { kind: 'workingTree' }
  | { kind: 'branch'; ref: string }
  /**
   * What `right` changed since it parted from `left` (`git diff left...right`, GV.4). Each is
   * `HEAD`, a full hash or a full ref name. The working tree takes no part.
   */
  | { kind: 'refs'; left: string; right: string }
  /** The commit an agent session started at (40 hex digits), against the working tree (AW.5). */
  | { kind: 'commit'; hash: string };
export type GitWorktree = { path: string; branch: string | null };
export type GitRefs = {
  root: string;
  worktrees: GitWorktree[];
  /** Full names under refs/heads/ and refs/remotes/. */
  refs: string[];
  truncated: boolean;
};
export type DiffChange =
  | 'modified'
  | 'added'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'typeChanged'
  | 'conflict'
  | 'untracked';
export type DiffFile = {
  path: string;
  oldPath: string | null;
  change: DiffChange;
  added: number | null;
  removed: number | null;
  binary: boolean;
  /** False when the name is not UTF-8: it shows, but the shown name cannot be asked for. */
  readable: boolean;
};
export type DiffList =
  | { kind: 'files'; files: DiffFile[]; truncated: boolean }
  | { kind: 'stopped'; reason: 'timeout' | 'tooLarge' };
export type FileDiff =
  { kind: 'text'; text: string } | { kind: 'tooLarge'; size: number | null } | { kind: 'timedOut' };

export const refLabel = (ref: string) => ref.replace(/^refs\/(heads|remotes|tags)\//, '');
export function sameBase(a: DiffBase, b: DiffBase) {
  if (a.kind === 'branch') return b.kind === 'branch' && a.ref === b.ref;
  if (a.kind === 'refs') return b.kind === 'refs' && a.left === b.left && a.right === b.right;
  if (a.kind === 'commit') return b.kind === 'commit' && a.hash === b.hash;
  return a.kind === b.kind;
}

export const changeMark: Record<DiffChange, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  copied: 'C',
  typeChanged: 'T',
  conflict: 'U',
  untracked: '?',
};
export const changeLabel: Record<DiffChange, string> = {
  get modified() {
    return tr('git.gitDiff.edit');
  },
  get added() {
    return tr('common.add');
  },
  get deleted() {
    return tr('common.delete');
  },
  get renamed() {
    return tr('git.gitDiff.rename');
  },
  get copied() {
    return tr('common.copy');
  },
  get typeChanged() {
    return tr('git.gitDiff.changeType');
  },
  get conflict() {
    return tr('git.gitDiff.conflict');
  },
  get untracked() {
    return tr('git.gitDiff.notTracked');
  },
};

/** POSIX single quotes, for a command the user copies into a shell. */
export const shellQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

/** The same diff in a terminal, for a file the review does not show. */
export function terminalCommand(base: DiffBase, file: DiffFile) {
  const path = shellQuote(file.path);
  if (file.change === 'untracked') return `git diff --no-index -- /dev/null ${path}`;
  const from =
    base.kind === 'workingTree'
      ? 'HEAD'
      : base.kind === 'refs'
        ? shellQuote(`${base.left}...${base.right}`)
        : base.kind === 'commit'
          ? shellQuote(base.hash)
          : `"$(git merge-base HEAD ${shellQuote(refLabel(base.ref))})"`;
  const paths = file.oldPath ? `${shellQuote(file.oldPath)} ${path}` : path;
  return `git diff ${from} -- ${paths}`;
}

export function sizeText(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

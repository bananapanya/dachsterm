import { tr } from '../../lib/i18n';
import type { MenuItem } from '../../components/ContextMenu';
import type { CommitFileOrigin } from './commitGraphModel';
import type { DiffChange, DiffFile } from './gitDiff';

/** Replies of `git_file_log` (`git_history.rs`, GV.4). */
export type FileCommit = {
  hash: string;
  parents: string[];
  author: string;
  /** Seconds since the epoch. */
  time: number;
  subject: string;
  /** The file as the commit changed it; empty for a merge Git shows without a diff. */
  files: DiffFile[];
};
export type FileLog =
  | { kind: 'log'; root: string; path: string; commits: FileCommit[]; hasMore: boolean }
  | { kind: 'notRepo'; detail: string }
  | { kind: 'noGit'; detail: string }
  | { kind: 'stopped'; reason: 'timeout' | 'tooLarge' };

/** One commit of the history, with the name the file had in it. */
export type HistoryRow = Omit<FileCommit, 'files'> & {
  path: string;
  /** The name before this commit renamed the file. */
  oldPath: string | null;
  /** Null for a merge shown without a diff. */
  change: DiffChange | null;
  readable: boolean;
};

/**
 * The name of the file in each commit, newest first. Git lists only renames, so the name is
 * carried down the history and changes below each commit that renamed the file.
 */
export function historyRows(commits: readonly FileCommit[], path: string): HistoryRow[] {
  let current = path;
  return commits.map(({ files, ...commit }) => {
    const entry = files.find((file) => file.path === current) ?? files[0];
    const moved = entry && (entry.change === 'renamed' || entry.change === 'copied');
    const row: HistoryRow = {
      ...commit,
      path: entry?.path ?? current,
      oldPath: moved ? entry.oldPath : null,
      change: entry?.change ?? null,
      readable: entry?.readable ?? true,
    };
    current = (moved && entry.oldPath) || row.path;
    return row;
  });
}

/**
 * The rows picked for a comparison. A plain click picks one; with Ctrl or Command a row is added
 * or taken away, and a third one replaces the older pick so two stay.
 */
export function pickRows(picked: readonly string[], hash: string, extend: boolean): string[] {
  if (!extend) return [hash];
  if (picked.includes(hash)) return picked.filter((item) => item !== hash);
  return picked.length < 2 ? [...picked, hash] : [picked[picked.length - 1]!, hash];
}

export type HistoryPair = { older: HistoryRow; newer: HistoryRow };

/**
 * What a row's "compare" means: the two picked rows when it is one of them, otherwise the last
 * other picked row and this one. Null with nothing else picked.
 */
export function comparePair(
  rows: readonly HistoryRow[],
  picked: readonly string[],
  hash: string,
): HistoryPair | null {
  const pair =
    picked.length === 2 && picked.includes(hash)
      ? picked
      : [picked.filter((item) => item !== hash).pop(), hash];
  const found = pair.map((item) => rows.findIndex((row) => row.hash === item));
  if (found.some((index) => index < 0) || found[0] === found[1]) return null;
  const [newer, older] = [Math.min(...found), Math.max(...found)].map((index) => rows[index]!);
  return { older: older!, newer: newer! };
}

/** The diff of two revisions: the left side under the name it had then. */
export const compareFile = ({ older, newer }: HistoryPair) => ({
  path: newer.path,
  oldPath: older.path === newer.path ? null : older.path,
});

/** A row as the commit graph's file, for the diff tab of that commit. */
export function commitFile(row: HistoryRow): { file: DiffFile; origin: CommitFileOrigin } {
  return {
    file: {
      path: row.path,
      oldPath: row.oldPath,
      change: row.change ?? 'modified',
      added: null,
      removed: null,
      binary: false,
      readable: row.readable,
    },
    origin: { hash: row.hash, parent: row.parents[0] ?? null },
  };
}

export type HistoryActions = {
  open: (row: HistoryRow) => void;
  compare: (pair: HistoryPair) => void;
  copy: (text: string) => void;
};

/** A row's menu: its diff, a comparison with the picked row, its hash. */
export function historyItems(
  rows: readonly HistoryRow[],
  picked: readonly string[],
  row: HistoryRow,
  actions: HistoryActions,
): MenuItem[] {
  const pair = comparePair(rows, picked, row.hash);
  return [
    {
      label: tr('git.fileHistory.openDiff'),
      disabled: !row.readable,
      run: () => actions.open(row),
    },
    {
      label: tr('git.fileHistory.comparePicked'),
      disabled: !pair || !pair.older.readable || !pair.newer.readable,
      hint: pair ? undefined : tr('git.fileHistory.pickAnother'),
      run: () => pair && actions.compare(pair),
    },
    {
      label: tr('git.fileHistory.copyHash'),
      separated: true,
      run: () => actions.copy(row.hash),
    },
  ];
}

/** The "file history" item of a file's menu. */
export const fileHistoryItem = (run: () => void, disabled = false): MenuItem => ({
  label: tr('git.fileHistory.menu'),
  disabled,
  run,
});

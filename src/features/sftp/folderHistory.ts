/** The folders one file panel showed, oldest first, and which of them is on screen. */
export type FolderHistory = { entries: readonly string[]; index: number };

export const noHistory: FolderHistory = { entries: [], index: -1 };

/** Older folders than this are forgotten. */
export const historyLimit = 50;

/**
 * The history after the panel showed `folder`. Arriving where back or forward led changes nothing.
 * Any other folder drops what was ahead, as a browser does.
 */
export function visited(history: FolderHistory, folder: string): FolderHistory {
  if (history.entries[history.index] === folder) return history;
  const entries = [...history.entries.slice(0, history.index + 1), folder].slice(-historyLimit);
  return { entries, index: entries.length - 1 };
}

/** One step back (-1) or forward (1): the folder to show and the history once there. */
export function stepped(
  history: FolderHistory,
  by: -1 | 1,
): { history: FolderHistory; folder: string } | null {
  const index = history.index + by;
  const folder = history.entries[index];
  if (folder === undefined) return null;
  return { history: { ...history, index }, folder };
}

/**
 * The row of `folder` that leads to `from`, when `from` is inside it: going up or back lands on
 * the folder just left. Local Windows paths use either separator.
 */
export function rowTowards(folder: string, from: string): string | null {
  const base = folder.replace(/[\\/]+$/, '');
  if (!from.startsWith(base) || !/^[\\/]/.test(from.slice(base.length))) return null;
  return from.slice(base.length).split(/[\\/]+/)[1] || null;
}

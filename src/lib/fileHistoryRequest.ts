import type { Source } from './source';

/**
 * A file whose history (GV.4) to show: `path` is relative to `folder`, which is the repository's
 * top folder or the folder the file is in. Git works out the rest.
 */
export type FileHistoryRequest = { source: Source; folder: string; path: string };
export type FileHistoryShown = FileHistoryRequest & { id: number };

let shown: FileHistoryShown | null = null;
let next = 0;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

/**
 * Shows a file's history in the sidebar's Git view, from a file tab, a file panel row or a Git
 * view row. The main window brings the Git view forward; the view shows it while its tab is on
 * the same source.
 */
export function requestFileHistory(request: FileHistoryRequest) {
  shown = { ...request, id: ++next };
  changed();
}

export function closeFileHistory() {
  if (!shown) return;
  shown = null;
  changed();
}

export const fileHistoryShown = () => shown;

export function subscribeFileHistory(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** One spelling of a path for Git: a Windows path with forward slashes. */
const forGit = (path: string) =>
  /^([A-Za-z]:|[\\/]{2})/.test(path) ? path.replace(/\\/g, '/') : path;

/** The request for a file named by its full path, run in the folder it is in. */
export function fileHistoryOf(source: Source, path: string): FileHistoryRequest | null {
  // An FTP server runs no Git.
  if (source.kind === 'ftp') return null;
  const full = forGit(path);
  const at = full.lastIndexOf('/');
  if (at < 0 || at === full.length - 1) return null;
  const folder = full.slice(0, at) || '/';
  // `C:` alone is the drive's current folder, not its top one.
  return {
    source,
    folder: /^[A-Za-z]:$/.test(folder) ? `${folder}/` : folder,
    path: full.slice(at + 1),
  };
}

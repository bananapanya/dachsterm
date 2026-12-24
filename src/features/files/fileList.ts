import { getLocale } from '../../lib/i18n';
import { isWindowsPath } from './pathSegments';
export type FileEntry = {
  name: string;
  directory: boolean;
  symlink: boolean;
  size: number | null;
  modified: number | null;
  permissions: number | null;
  /** Local files report the OS attribute. Remote files use the leading dot convention. */
  hidden?: boolean;
};
export type FileListView = { showHidden: boolean; filter: string; sort: string };
/** `name` is relative to the listed folder, and `label` is what the row displays. */
export type TreeRow<T extends FileEntry = FileEntry> = T & {
  label: string;
  depth: number;
  expanded: boolean;
};

// macOS can list decomposed file names while the same name is typed in composed form.
const searchName = (name: string) => name.normalize('NFC').toLocaleLowerCase();

export function visibleEntries<T extends FileEntry>(entries: T[], view: FileListView) {
  const filter = searchName(view.filter);
  const [column, reverse] = view.sort.split('-');
  return entries
    .filter(
      (e) =>
        (view.showHidden || !(e.hidden ?? e.name.startsWith('.'))) &&
        (!filter || searchName(e.name).includes(filter)),
    )
    .sort(
      (a, b) =>
        Number(b.directory) - Number(a.directory) ||
        (reverse === 'reverse' ? -1 : 1) *
          (column === 'size'
            ? (b.size ?? 0) - (a.size ?? 0)
            : column === 'date'
              ? (b.modified ?? 0) - (a.modified ?? 0)
              : a.name.localeCompare(b.name)),
    );
}

/** An open folder stays listed when only something inside it matches the filter. */
export function flattenTree<T extends FileEntry>(
  entries: T[],
  children: ReadonlyMap<string, T[]>,
  expanded: ReadonlySet<string>,
  view: FileListView,
  parent = '',
  depth = 0,
): TreeRow<T>[] {
  const rows: TreeRow<T>[] = [];
  const filter = searchName(view.filter);
  for (const entry of visibleEntries(entries, { ...view, filter: '' })) {
    const name = parent ? `${parent}/${entry.name}` : entry.name;
    const open = entry.directory && expanded.has(name);
    const below = open
      ? flattenTree(children.get(name) ?? [], children, expanded, view, name, depth + 1)
      : [];
    if (below.length || !filter || searchName(entry.name).includes(filter))
      rows.push({ ...entry, name, label: entry.name, depth, expanded: open }, ...below);
  }
  return rows;
}

/** Selecting a folder and something inside it must act on the folder once. */
export function withoutNested(names: string[]) {
  const selected = new Set(names);
  return names.filter((name) => {
    for (let end = name.lastIndexOf('/'); end > 0; end = name.lastIndexOf('/', end - 1))
      if (selected.has(name.slice(0, end))) return false;
    return true;
  });
}

/** The keys held during a click on a row, which change how it selects. */
export type ClickKeys = { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean };

export function selectionAfterClick(
  visible: string[],
  selection: string[],
  name: string,
  anchor: string,
  event: ClickKeys,
) {
  if (event.shiftKey && anchor) {
    const a = visible.indexOf(anchor);
    const b = visible.indexOf(name);
    return visible.slice(Math.min(a < 0 ? b : a, b), Math.max(a, b) + 1);
  }
  if (event.ctrlKey || event.metaKey)
    return selection.includes(name) ? selection.filter((n) => n !== name) : [...selection, name];
  return [name];
}

/**
 * A name under a folder, written with the folder's own separator. A Windows folder of this PC
 * takes `\`, also between the parts of a name inside an opened subfolder (`src/app`), since a
 * Windows name cannot hold `/`. A POSIX name may hold `\`, so only its `/` separates.
 */
export function childPath(directory: string, name: string) {
  if (isWindowsPath(directory))
    return `${directory.replace(/[\\/]+$/, '')}\\${name.replace(/\//g, '\\')}`;
  // Elsewhere a backslash is part of the folder's name.
  return `${directory.replace(/\/+$/, '')}/${name}`;
}

export type FileListing = { path: string; entries: FileEntry[] };
export type BatchOutcome = { completed: string[]; errors: string[] };
/** The day a file last changed, in the display language; empty when the server did not say. */
export const dayOf = (seconds?: number | null) =>
  seconds ? new Date(seconds * 1000).toLocaleDateString(getLocale()) : '';

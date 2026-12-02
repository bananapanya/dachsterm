// What an archive tab shows, worked out from the flat list `archive_list` returns: the folder tree,
// which rows are open, and the words for sizes, times and counts.
import { tr, type MessageKey } from '../../../lib/i18n';

export type ArchiveEntryKind = 'file' | 'directory' | 'link' | 'special' | 'unsafe';

/** One entry of `archive_list` (`archive_view.rs`). */
export type ArchiveEntry = {
  /** The path inside the archive. For an `unsafe` entry, only what to show. */
  name: string;
  kind: ArchiveEntryKind;
  size: number;
  modified: number | null;
};

export type ArchiveListing = {
  entries: ArchiveEntry[];
  /** The archive holds more entries than the list does. */
  truncated: boolean;
  /** The times are a clock with no zone, read as UTC: shown as they are, not converted. */
  localTimes: boolean;
};

export type ArchiveNode = {
  /** Unique in the tree. The entry's path, except for a row that has none to open. */
  key: string;
  /** The path to ask `archive_entry_read` for. Null for a folder nothing listed and for unsafe rows. */
  path: string | null;
  label: string;
  kind: ArchiveEntryKind;
  size: number;
  modified: number | null;
  children: ArchiveNode[];
};

export type ArchiveRow = { node: ArchiveNode; depth: number; expanded: boolean };

/** How many rows are drawn before the rest wait behind a button. */
export const ROW_STEP = 2000;

const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
const rank = (node: ArchiveNode) =>
  node.kind === 'unsafe' ? 2 : node.kind === 'directory' ? 0 : 1;

function sort(nodes: ArchiveNode[]) {
  // Names that are no path stay in the order they were stored: they are not names to look up.
  nodes.sort(
    (a, b) => rank(a) - rank(b) || (a.kind === 'unsafe' ? 0 : collator.compare(a.label, b.label)),
  );
  for (const node of nodes) if (node.children.length) sort(node.children);
}

/**
 * The entries as a tree: folders first, then names in order. A folder an archive did not list
 * itself, which is common, is made from the paths under it. Entries that cannot be opened because
 * of their name come last, at the top level, under the name as it was stored.
 */
export function buildTree(entries: readonly ArchiveEntry[]): ArchiveNode[] {
  const roots: ArchiveNode[] = [];
  const folders = new Map<string, ArchiveNode>();
  const folder = (path: string): ArchiveNode => {
    const known = folders.get(path);
    if (known) return known;
    const cut = path.lastIndexOf('/');
    const made: ArchiveNode = {
      key: `${path}/`,
      path: null,
      label: path.slice(cut + 1),
      kind: 'directory',
      size: 0,
      modified: null,
      children: [],
    };
    folders.set(path, made);
    (cut < 0 ? roots : folder(path.slice(0, cut)).children).push(made);
    return made;
  };
  entries.forEach((entry, index) => {
    if (entry.kind === 'unsafe') {
      roots.push({ ...entry, key: `unsafe:${index}`, path: null, label: entry.name, children: [] });
      return;
    }
    if (entry.kind === 'directory') {
      const node = folder(entry.name);
      node.path = entry.name;
      node.modified = entry.modified;
      return;
    }
    const cut = entry.name.lastIndexOf('/');
    const node = {
      ...entry,
      key: entry.name,
      path: entry.name,
      label: entry.name.slice(cut + 1),
      children: [],
    };
    (cut < 0 ? roots : folder(entry.name.slice(0, cut)).children).push(node);
  });
  sort(roots);
  return roots;
}

/** A lone top folder, and each lone folder inside it, starts open: nothing else is there to see. */
export function openAtFirst(roots: readonly ArchiveNode[]): Set<string> {
  const open = new Set<string>();
  let level = roots;
  while (level.length === 1 && level[0].kind === 'directory') {
    open.add(level[0].key);
    level = level[0].children;
  }
  return open;
}

/** The rows on screen, top to bottom: a folder's children follow it only while it is open. */
export function visibleRows(
  roots: readonly ArchiveNode[],
  open: ReadonlySet<string>,
): ArchiveRow[] {
  const rows: ArchiveRow[] = [];
  const walk = (nodes: readonly ArchiveNode[], depth: number) => {
    for (const node of nodes) {
      const expanded = node.kind === 'directory' && open.has(node.key);
      rows.push({ node, depth, expanded });
      if (expanded) walk(node.children, depth + 1);
    }
  };
  walk(roots, 0);
  return rows;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** `2026-03-04 15:07`, in this computer's zone unless the archive kept a clock with no zone. */
export function formatModified(seconds: number | null, localTimes: boolean) {
  if (seconds === null) return '';
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const [year, month, day, hour, minute] = localTimes
    ? [
        date.getUTCFullYear(),
        date.getUTCMonth() + 1,
        date.getUTCDate(),
        date.getUTCHours(),
        date.getUTCMinutes(),
      ]
    : [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes()];
  return `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}`;
}

/** Why a row cannot be opened, or null when it can. */
export function blockedReason(kind: ArchiveEntryKind) {
  if (kind === 'unsafe') return tr('editor.archiveModel.unsafeEntry');
  if (kind === 'link') return tr('editor.archiveModel.linkEntry');
  if (kind === 'special') return tr('editor.archiveModel.specialEntry');
  return null;
}

const containers: Record<string, MessageKey> = {
  zip: 'editor.archiveModel.zipArchive',
  tar: 'editor.archiveModel.tarArchive',
  'tar.gz': 'editor.archiveModel.tarGzArchive',
};

/** The archive's kind in words, from the id `file_read` gives it. */
export const containerLabel = (format: string) =>
  tr(Object.hasOwn(containers, format) ? containers[format] : 'editor.archiveModel.archive');

/** `항목 1,234개`, with what was left out when the list was cut. */
export function countLabel(listing: Pick<ArchiveListing, 'entries' | 'truncated'>) {
  const count = tr('editor.archiveModel.entryCount', {
    count: listing.entries.length.toLocaleString('en-US'),
  });
  return listing.truncated ? tr('editor.archiveModel.firstPartOnly', { count }) : count;
}

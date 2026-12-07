/** v1 tree as read from disk. Paths below a collection use '/' on both platforms. */
export type TreeItem = {
  path: string;
  name: string;
  kind: 'folder' | 'request';
  seq: number;
  method: string | null;
  specRemoved?: boolean;
  error: string | null;
  children: TreeItem[];
};

export type CollectionTree = { id: string; name: string; items: TreeItem[] };
export type OpenCollection = { root: string; tree: CollectionTree | null; error: string | null };
export type TreeAction =
  | { kind: 'create'; parent: string; itemKind: TreeItem['kind']; name: string }
  | { kind: 'createTcp'; parent: string; name: string }
  | { kind: 'rename' | 'duplicate'; path: string; name: string }
  | { kind: 'delete'; path: string }
  | { kind: 'move'; path: string; parent: string; before?: string };

export type ApiRow = {
  root: string;
  path: string;
  name: string;
  kind: TreeItem['kind'] | 'collection';
  method: string | null;
  specRemoved?: boolean;
  error: string | null;
  depth: number;
  key: string;
  expanded: boolean;
};

export type ApiRequestLocation = Pick<ApiRow, 'root' | 'path' | 'method' | 'name'> & {
  initial?: import('../request/model').RequestData;
  historyId?: number;
  historySnapshot?: boolean;
  historyEnvironment?: string | null;
  documentKind?: 'variables' | 'mock' | 'runner' | 'load' | 'serverMeasurement';
};
export type ApiOpenMode = 'preview' | 'keep' | 'new';
export type OpenApiRequest = (location: ApiRequestLocation, mode?: ApiOpenMode) => void;
export type RelocateApiRequest = (root: string, oldPath: string, newPath: string) => void;
/** A move to another collection copies the source. Renames also change paths below a folder. */
export function changedItemPath(action: TreeAction, itemKind: TreeItem['kind'] | undefined) {
  if (action.kind === 'move')
    return [action.parent, action.path.split('/').at(-1)].filter(Boolean).join('/');
  if (action.kind === 'rename')
    return [parentOf(action.path), action.name + (itemKind === 'request' ? '.req.json' : '')]
      .filter(Boolean)
      .join('/');
  return null;
}
export const rowKey = (root: string, path: string) => JSON.stringify([root, path]);
export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
// A NUL cannot occur in a disk path. Catalog documents can share a display name with any request.
export const catalogPath = (kind: 'mock' | 'load', name: string) => '\0' + kind + '/' + name;
export function collectionTabItem(entry?: ApiRequestLocation & { id: string }) {
  if (!entry?.root || !entry.path) return null;
  const { id, root, path, name, method, documentKind } = entry;
  if (documentKind === 'mock' || documentKind === 'load')
    return {
      id,
      root,
      name,
      method,
      parent: '',
      key: rowKey(root, catalogPath(documentKind, path)),
    };
  if (documentKind) return null;
  return { id, root, name, method, parent: parentOf(path), key: rowKey(root, path) };
}
export type ActiveCollectionItem = ReturnType<typeof collectionTabItem>;
export const folderName = (root: string) => root.split(/[\\/]/).filter(Boolean).at(-1) ?? root;
const fold = (value: string) => value.normalize('NFC').toLocaleLowerCase();
export const matchesRequest = (name: string, method: string | null, query: string) =>
  fold(`${name} ${method ?? ''}`).includes(fold(query.trim()));

/** Searching reveals matching requests and their ancestors without changing the saved expansion. */
export function visibleRows(
  collections: OpenCollection[],
  expansion: ReadonlyMap<string, boolean>,
  query: string,
): ApiRow[] {
  const wanted = fold(query.trim());
  const rows: ApiRow[] = [];
  function visit(row: ApiRow, children: TreeItem[]) {
    const index = rows.length;
    rows.push(row);
    if (row.kind === 'request') {
      if (wanted && !matchesRequest(row.name, row.method, wanted)) rows.pop();
      return;
    }
    row.expanded = wanted ? true : (expansion.get(row.key) ?? row.kind === 'collection');
    if (row.expanded) {
      for (const { path, name, kind, method, specRemoved, error, children: nested } of children) {
        visit(
          {
            root: row.root,
            path,
            name,
            kind,
            method,
            specRemoved,
            error,
            depth: row.depth + 1,
            key: rowKey(row.root, path),
            expanded: false,
          },
          nested,
        );
      }
    }
    if (wanted && rows.length === index + 1) rows.pop();
  }
  for (const { root, tree, error } of collections) {
    visit(
      {
        root,
        path: '',
        kind: 'collection',
        name: tree?.name ?? folderName(root),
        method: null,
        error,
        depth: 0,
        key: rowKey(root, ''),
        expanded: false,
      },
      tree?.items ?? [],
    );
  }
  return rows;
}

export type DropPoint = { row: ApiRow; side: 'before' | 'after' | 'inside' };
export type MoveAction = Extract<TreeAction, { kind: 'move' }>;

/** Translate gaps between visible rows into a stable sibling path for the disk operation. */
export function dropAction(source: ApiRow, point: DropPoint, rows: ApiRow[]): MoveAction | null {
  const { row, side } = point;
  if (source.kind === 'collection' || source.error || source.key === row.key) return null;
  if (side === 'inside' && (row.error || row.kind === 'request')) return null;
  if (side !== 'inside' && row.kind === 'collection') return null;
  const parent = side === 'inside' ? row.path : parentOf(row.path);
  if (source.root === row.root && (parent === source.path || parent.startsWith(source.path + '/')))
    return null;
  let before: string | undefined;
  if (side === 'before') before = row.path;
  if (side === 'after') {
    const next = rows.slice(rows.indexOf(row) + 1).find((other) => other.depth <= row.depth);
    if (next?.root === row.root && next.depth === row.depth) before = next.path;
  }
  if (source.root === row.root && before === source.path) return null;
  return { kind: 'move', path: source.path, parent, before };
}

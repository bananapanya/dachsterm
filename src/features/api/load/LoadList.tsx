import {
  rowKey,
  visibleRows,
  type ApiRow,
  type OpenCollection,
  type TreeItem,
} from '../collections/model';
import type { SidebarDocument } from '../mock/MockList';
export type SidebarRow = ApiRow & { document?: SidebarDocument };
export function documentRows(
  collections: OpenCollection[],
  catalogs: { root: string; documents: SidebarDocument[] }[],
  expansion: Map<string, boolean>,
  search: string,
): SidebarRow[] {
  const byRoot = new Map(catalogs.map((c) => [c.root, c.documents]));
  const documents = new Map<string, SidebarDocument>();
  const decorated = collections.map((c) => {
    const extra = byRoot.get(c.root);
    if (!c.tree || !extra?.length) return c;
    const items = extra.map((doc): TreeItem => {
      // A NUL cannot occur in a disk path, including on a user-provided collection.
      const path = '\0' + doc.kind + '/' + doc.name;
      documents.set(rowKey(c.root, path), doc);
      return {
        path,
        name: doc.name,
        kind: 'request',
        method: doc.kind === 'mock' ? 'Mock' : 'Load',
        seq: 0,
        error: null,
        children: [],
      };
    });
    return { ...c, tree: { ...c.tree, items: [...c.tree.items, ...items] } };
  });
  return visibleRows(decorated, expansion, search).map((row) => {
    const document = documents.get(row.key);
    return document ? { ...row, document } : row;
  });
}

import { call } from '../../../lib/ipc';
import type { RequestData } from '../request/model';
import { rowKey, type CollectionTree, type TreeItem } from './model';

export type RequestFolder = { root: string; parent: string };
export const folderSaved = 'dachsterm-api-folder-saved';
type FiledRequest = RequestFolder & { path: string };

export function onRequestFiled(receive: (destination: FiledRequest) => void) {
  const listener = (event: Event) => receive((event as CustomEvent<FiledRequest>).detail);
  window.addEventListener(folderSaved, listener);
  return () => window.removeEventListener(folderSaved, listener);
}

export function expandFiledFolder(current: Map<string, boolean>, { root, parent }: RequestFolder) {
  const next = new Map(current).set(rowKey(root, ''), true);
  const parts = parent.split('/').filter(Boolean);
  parts.forEach((_, i) => next.set(rowKey(root, parts.slice(0, i + 1).join('/')), true));
  return next;
}

export function foldersOf(items: TreeItem[]): TreeItem[] {
  return items.flatMap((item) =>
    item.kind === 'folder' && !item.error ? [item, ...foldersOf(item.children)] : [],
  );
}

export async function storeRequest(folder: RequestFolder, document: RequestData, name?: string) {
  let filename = name ?? document.name;
  if (name === undefined) {
    const tree = await call<CollectionTree>('api_tree', { root: folder.root });
    const children = folder.parent
      ? (foldersOf(tree.items).find((item) => item.path === folder.parent)?.children ?? [])
      : tree.items;
    const names = new Set(children.map((item) => item.name.toLocaleLowerCase()));
    for (let n = 2; names.has(filename.toLocaleLowerCase()); n++)
      filename = document.name + ' (' + n + ')';
  }
  const path = await call<string>('api_request_create', { ...folder, name: filename, document });
  window.dispatchEvent(new CustomEvent(folderSaved, { detail: { ...folder, path } }));
  window.dispatchEvent(new Event('dachsterm-api-changed'));
  return { root: folder.root, path };
}

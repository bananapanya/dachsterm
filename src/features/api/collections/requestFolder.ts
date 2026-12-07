import { call } from '../../../lib/ipc';
import { tr } from '../../../lib/i18n';
import { readSetting, saveSetting } from '../../../lib/saveSetting';
import { requestDisplayName } from '../request/draft';
import type { RequestData } from '../request/model';
import { rowKey, type CollectionTree, type TreeItem } from './model';

export type RequestFolder = { root: string; parent: string };
export const folderSaved = 'dachsterm-api-folder-saved';
type FiledRequest = RequestFolder & { path: string };
const recentKey = 'dachsterm.api.lastRequestFolder';

export function rememberRequestFolder(folder: RequestFolder) {
  saveSetting(recentKey, JSON.stringify(folder));
}

export function recentRequestFolder(): RequestFolder | null {
  try {
    const value = JSON.parse(readSetting(recentKey) ?? 'null');
    return value && typeof value.root === 'string' && typeof value.parent === 'string'
      ? value
      : null;
  } catch {
    return null;
  }
}

export function suggestRequestName(document: Pick<RequestData, 'name' | 'url' | 'method'>) {
  const text = requestDisplayName(document)
    .replace(/[<>:"/\\|?*\p{Cc}]+/gu, '-')
    .replace(/^[ .]+|[ .]+$/g, '');
  const encoder = new TextEncoder();
  let size = 0,
    name = '';
  for (const char of text) {
    size += encoder.encode(char).length;
    if (size > 180) break; // Leave room for a suffix and request sidecars on both platforms.
    name += char;
  }
  name = name.trimEnd().replace(/\.+$/, '') || tr('api.newDraft');
  if (/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])\s*(?:\.|$)/i.test(name))
    name = '_' + name;
  return name;
}

export function ensureDefaultCollection() {
  return call<string>('api_collection_new', { name: tr('api.myRequests'), reuseManaged: true });
}

export async function storeDefaultRequest(document: RequestData, contextRoot = '') {
  const roots = await call<string[]>('api_collection_list');
  const recent = recentRequestFolder();
  const candidates = [recent, contextRoot ? { root: contextRoot, parent: '' } : null];
  for (const folder of candidates) {
    if (!folder || !roots.includes(folder.root)) continue;
    const tree = await call<CollectionTree>('api_tree', { root: folder.root }).catch(() => null);
    if (
      tree &&
      (!folder.parent || foldersOf(tree.items).some((item) => item.path === folder.parent))
    )
      return storeRequest(folder, document);
  }
  return storeRequest({ root: await ensureDefaultCollection(), parent: '' }, document);
}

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
  const path = await call<string>('api_request_create', {
    ...folder,
    name: name ?? suggestRequestName(document),
    document,
    uniqueName: name === undefined,
  });
  rememberRequestFolder(folder);
  window.dispatchEvent(new CustomEvent(folderSaved, { detail: { ...folder, path } }));
  window.dispatchEvent(new Event('dachsterm-api-changed'));
  return { root: folder.root, path };
}

import type { TerminalSession } from '../features/terminal/session';
import { tr } from '../lib/i18n';
import {
  placeKey,
  type CurrentWorkspace,
  type FolderPlace,
  type NamedFolder,
} from '../lib/workspaceFolders';
import type { PaletteItem } from './paletteSearch';

/** As many named folders as a workspace keeps (the backend's limit). */
export const MAX_FOLDERS = 50;

type Tab = Pick<TerminalSession, 'kind' | 'localTarget'> & {
  profile: Pick<TerminalSession['profile'], 'id'>;
};

/**
 * Where a tab's folders belong as named folders: its saved SSH session, or the shell of this PC
 * (WSL included). Others have none: FTP has no folder menu, and a pod or Telnet tab no files.
 */
export function folderPlaceOf(tab: Tab): FolderPlace | null {
  if (tab.kind === 'ssh') return { kind: 'saved', profileId: tab.profile.id };
  if (tab.kind === 'local' && tab.localTarget)
    return { kind: 'local', targetId: tab.localTarget.id };
  return null;
}

export const samePlace = (a: FolderPlace, b: FolderPlace) =>
  a.kind === b.kind && placeKey(a) === placeKey(b);
export const isNamed = (folders: readonly NamedFolder[], place: FolderPlace, path: string) =>
  folders.some((f) => samePlace(f.place, place) && f.path === path);

/** The tab a named folder opens in: the focused one when it is at that place, else the first. */
export function tabAt<T extends Tab>(
  place: FolderPlace,
  inOrder: readonly T[],
  focused: T | undefined,
): T | undefined {
  const at = (tab: T) => {
    const own = folderPlaceOf(tab);
    return !!own && samePlace(own, place);
  };
  return focused && at(focused) ? focused : inOrder.find(at);
}

export type FolderLinks<T> = {
  tabAt(place: FolderPlace): T | undefined;
  /** The session's or shell's name, for the item's second line. */
  placeName(place: FolderPlace): string;
  /** Shows the tab's file view at the folder. */
  go(tab: T, folder: NamedFolder): void;
};

/**
 * The palette's items for the open workspace's named folders (IX.9). A folder whose place has no
 * tab open is blocked with the reason: opening a new connection is another action.
 */
export function folderItems<T>(
  current: CurrentWorkspace | null,
  links: FolderLinks<T>,
): PaletteItem[] {
  if (!current) return [];
  const heading = tr('app.workspaceFolderItems.heading', { name: current.name });
  return current.folders.map((folder): PaletteItem => {
    const tab = links.tabAt(folder.place);
    return {
      id: `workspace-folder:${folder.place.kind}:${placeKey(folder.place)}:${folder.path}`,
      title: folder.name,
      group: 'workspaceFolder',
      heading,
      detail: `${links.placeName(folder.place)} · ${folder.path}`,
      blocked: tab ? null : tr('app.workspaceFolderItems.noTab'),
      run: () => tab && links.go(tab, folder),
    };
  });
}

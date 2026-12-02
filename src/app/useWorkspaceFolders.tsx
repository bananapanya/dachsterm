import { useState } from 'react';
import type { TerminalSession } from '../features/terminal/session';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import { tr } from '../lib/i18n';
import { errorText, UserError, type Profile } from '../lib/ipc';
import { workspaceFolders, type FolderPlace, type NamedFolder } from '../lib/workspaceFolders';
import type { FolderMenuActions } from './folderActions';
import { getWorkspace, saveWorkspace } from './namedWorkspaceCalls';
import type { Workspace } from './useWorkspaceLayout';
import { WorkspaceFolderDialog } from './WorkspaceFolderDialog';
import {
  folderItems,
  folderPlaceOf,
  isNamed,
  MAX_FOLDERS,
  samePlace,
  tabAt,
  type FolderLinks,
} from './workspaceFolderItems';
import { allTabs, tabKey } from './workspaceLayout';

type Adding = { place: FolderPlace; path: string; placeName: string };

/**
 * The open workspace's named folders (IX.9): adding and dropping them from a folder's menu or the
 * list window, and the palette's items that go to one. They are kept in the workspace itself, so
 * each change reads it and saves it again; the main window is the only one that changes it.
 */
export function useWorkspaceFolders({
  workspace,
  sessions,
  profiles,
  locals,
  changed,
}: {
  workspace: Workspace;
  sessions: readonly TerminalSession[];
  profiles: readonly Profile[];
  locals: readonly LocalTarget[];
  /** After a workspace was saved again, for the lists that show it. */
  changed: () => void;
}) {
  const [adding, setAdding] = useState<Adding | null>(null);
  const placeName = (place: FolderPlace) =>
    (place.kind === 'saved'
      ? profiles.find((p) => p.id === place.profileId)?.name
      : locals.find((l) => l.id === place.targetId)?.name) ?? tr('app.workspaceFolderItems.gone');

  /** Saves `id` with its folders changed; the open workspace takes them when it is that one. */
  const change = async (id: string, edit: (folders: NamedFolder[]) => NamedFolder[]) => {
    const saved = await getWorkspace(id);
    const folders = edit(saved.data.folders);
    const entry = await saveWorkspace(id, saved.name, { ...saved.data, folders });
    const open = workspaceFolders.snapshot();
    if (open?.id === id) workspaceFolders.set({ ...open, name: entry.name, folders });
    changed();
  };
  const removeFolder = (id: string, folder: NamedFolder) =>
    change(id, (list) =>
      list.filter((f) => !(samePlace(f.place, folder.place) && f.path === folder.path)),
    );

  /** What a tab's folder menu offers while a workspace is open. */
  const menuOf = (session: TerminalSession): FolderMenuActions['workspaceFolder'] => {
    const open = workspaceFolders.snapshot();
    const place = folderPlaceOf(session);
    if (!open || !place) return undefined;
    return {
      has: (path) => isNamed(open.folders, place, path),
      add: (path) => setAdding({ place, path, placeName: placeName(place) }),
      remove: (path) =>
        // A failed save leaves the folder named; the menu shows it again next time.
        void removeFolder(open.id, { name: '', place, path }).catch((e: unknown) =>
          session.notice(errorText(e)),
        ),
    };
  };

  const items = (go: FolderLinks<TerminalSession>['go']) => {
    const order = allTabs(workspace.layout.root).flatMap(
      (ref) =>
        sessions.find((s) => tabKey({ kind: 'session', tabId: s.tabId }) === tabKey(ref)) ?? [],
    );
    const focused = sessions.find(
      (s) => tabKey({ kind: 'session', tabId: s.tabId }) === workspace.focusedGroup.active,
    );
    return folderItems(workspaceFolders.snapshot(), {
      tabAt: (place) => tabAt(place, order, focused),
      placeName,
      go,
    });
  };

  const open = workspaceFolders.snapshot();
  const dialog = adding && open && (
    <WorkspaceFolderDialog
      workspace={open.name}
      place={adding.placeName}
      path={adding.path}
      add={async (name) => {
        if (open.folders.length >= MAX_FOLDERS)
          throw new UserError(tr('app.workspaceFolderDialog.tooMany', { count: MAX_FOLDERS }));
        const folder = { name, place: adding.place, path: adding.path };
        await change(open.id, (list) => [...list, folder]);
      }}
      close={() => setAdding(null)}
    />
  );
  return { menuOf, removeFolder, items, dialog };
}

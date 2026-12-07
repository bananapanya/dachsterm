import { lazy, Suspense, useState } from 'react';
import { folderOf, type SearchMode } from '../features/search/searchState';
import type { HitActions, SearchPlace } from '../features/search/SearchTab';
import { AddressBar } from '../features/files/AddressBar';
import type { TerminalSession } from '../features/terminal/session';
import { localTargetOf, sessionSource } from '../features/terminal/sessionKind';
import { requestAddressGo } from '../lib/addressRequest';
import type { HandoffOf } from '../lib/handoff';
import { tr } from '../lib/i18n';
import { isMac } from '../lib/platform';
import { localShell, type LocalShell } from '../lib/shell';
import { sameSource } from '../lib/source';
import { insertBlocked, type FolderTerminal } from './folderActions';
import { PlainTab } from './GroupTabBar';
import { sessionKey } from './tabOpening';
import type { Workspace } from './useWorkspaceLayout';
import { tabKey } from './workspaceLayout';

const SearchTab = lazy(() => import('../features/search/SearchTab'));

const searchRef = { kind: 'tool', id: 'search' } as const;
const searchKey = tabKey(searchRef);
const title = () => tr('app.useSearchTab.title');

/** What the search tab reaches in the rest of the app: file tabs, terminals and the sidebar. */
export type SearchLinks = {
  files: {
    open(
      session: TerminalSession,
      path: string,
      pinned: boolean,
      beside?: string,
      line?: number,
    ): void;
  };
  folders: Pick<FolderTerminal, 'insertPath' | 'openHere'>;
  /** Shows the sidebar's file view. */
  showFiles(): void;
};

type Opened = SearchPlace & {
  /** By name or by content: set by the place handed over, then by the user. */
  mode: SearchMode;
  /** The terminal tab the folder came from, whose files the results open as. */
  tabId: string;
  /** Whose recent folders the address bar offers: a saved session's ID, or a local shell's. */
  recent: string;
  shell: LocalShell;
  /** The words handed over with the folder, searched at once. */
  query?: string;
  /** Counts the folders handed over, so each one gives the words field the focus. */
  received: number;
};

const sourceOf = (session: TerminalSession) => sessionSource(session);

/**
 * The one search tab (FX.4, FX.5). It is opened on a folder of a tab's files and searches there by
 * name or by content; a file it finds opens as that tab's files do, beside the search tab rather
 * than over it, and at the found line.
 */
export function useSearchTab({
  workspace,
  sessions,
  links,
}: {
  workspace: Workspace;
  sessions: TerminalSession[];
  links: SearchLinks;
}) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const onPlace = (session: TerminalSession, place: Pick<Opened, 'source'>) => {
    const source = sourceOf(session);
    return !!source && sameSource(source, place.source);
  };
  // The tab the folder came from, or another on the same place once that one is closed.
  const session =
    opened &&
    (sessions.find((s) => s.tabId === opened.tabId && onPlace(s, opened)) ??
      sessions.find((s) => onPlace(s, opened)));

  /** Opens the tab on the folder. False when no tab shows those files any more. */
  const receive = ({ source, root, mode, query }: HandoffOf<'fileSearch'>) => {
    const candidates = sessions.filter((s) => onPlace(s, { source }));
    const focused = workspace.focusedGroup.active;
    const from = candidates.find((s) => sessionKey(s) === focused) ?? candidates[0];
    if (!from) return false;
    const target = localTargetOf(from);
    setOpened((old) => ({
      source,
      root,
      mode,
      query,
      name: from.profile.name,
      host: source.kind === 'ssh' ? 'server' : target?.kind === 'wsl' ? 'wsl' : 'local',
      tabId: from.tabId,
      recent: target ? target.id : from.profile.id,
      shell: target ? localShell(target, isMac) : 'posix',
      received: (old?.received ?? 0) + 1,
    }));
    workspace.open(searchRef);
    return true;
  };
  const close = (key: string) => {
    if (key !== searchKey) return false;
    setOpened(null);
    workspace.close(key);
    return true;
  };
  const actions = (place: Opened, from: TerminalSession): HitActions => ({
    open: (path, pinned, line) => links.files.open(from, path, pinned, searchKey, line),
    reveal: (path) => {
      const { folder, name } = folderOf(path);
      // A file view that appears now starts there, and the request then selects the file.
      from.rememberFileLocation(folder);
      links.showFiles();
      requestAddressGo(place.source, folder, name);
    },
    insertPath: insertBlocked(from) ? undefined : (path) => links.folders.insertPath(from, path),
  });
  const nowhere: HitActions = { open: () => {}, reveal: () => {} };
  return {
    order: opened ? [searchRef] : [],
    receive,
    close,
    title: (key: string) => (key === searchKey && opened ? title() : undefined),
    /** The terminal whose files the focused search tab shows, so the sidebar shows them too. */
    owner: (key: string) => (key === searchKey ? (session ?? undefined) : undefined),
    renderTab: (active: boolean, select: () => void) => (
      <PlainTab
        tabKey={searchKey}
        title={title()}
        active={active}
        select={select}
        close={() => close(searchKey)}
      />
    ),
    renderCell: (visible: boolean) =>
      opened && (
        <Suspense fallback={visible ? <p>{tr('app.app.preparing')}</p> : null}>
          <SearchTab
            place={opened}
            mode={opened.mode}
            chooseMode={(mode) => setOpened((old) => old && { ...old, mode })}
            focusKey={opened.received}
            given={opened.query}
            gone={session ? undefined : tr('app.useSearchTab.gone')}
            actions={session ? actions(opened, session) : nowhere}
            folderBar={
              <AddressBar
                label={tr('app.useSearchTab.folder')}
                source={opened.source}
                place={opened.recent}
                shell={opened.shell}
                path={opened.root}
                go={(root) => setOpened((old) => old && { ...old, root })}
                requests={false}
              />
            }
          />
        </Suspense>
      ),
  };
}

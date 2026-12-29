import { lazy, Suspense } from 'react';
import type { AgentCommand } from '../features/agents/agentHere';
import { FileHistoryHost } from '../features/git/FileHistoryPanel';
import { GitView } from '../features/git/GitView';
import type { TerminalSession } from '../features/terminal/session';
import { favoritePlaceOf, thisPc, type FavoriteActions } from './folderFavorites';
import type { FolderMenuActions, FolderTerminal } from './folderActions';
import { gitLinks, type GitLinkDeps } from './gitLinks';
import { SidebarFiles } from './SidebarFiles';
import type { SidebarView } from './SidebarTabs';
import { placeOf, type TabPlace } from './tabOpening';
import type { FileTabOpeners } from './useFileTabs';

const ApiSidebar = lazy(() => import('../features/api/ApiSidebar'));

export function SidebarViews({
  api,
  visible,
  view,
  session,
  showConnections,
  startAgent,
  openChat,
  analyzeFolder,
  workspaceFolder,
  terminal,
  git,
  files,
}: {
  api: Pick<
    ReturnType<typeof import('./useApiTabs').useApiTabs>,
    | 'open'
    | 'relocate'
    | 'sidebarTask'
    | 'sidebarDone'
    | 'originAccess'
    | 'actions'
    | 'activeItem'
    | 'tabActivation'
  >;
  visible: boolean;
  view: SidebarView;
  session: TerminalSession | undefined;
  showConnections: () => void;
  startAgent: (folder: string) => void;
  openChat: (folder: string) => void;
  analyzeFolder: (path: string) => void;
  /** The open named workspace's folder items for a tab's folders (IX.9). */
  workspaceFolder: (session: TerminalSession) => FolderMenuActions['workspaceFolder'];
  terminal: FolderTerminal;
  /** What the Git view reaches in the rest of the window. */
  git: GitLinkDeps & { agent: { tree: { favorites: FavoriteActions } } };
  files: FileTabOpeners;
}) {
  const links = gitLinks(git);
  // A folder of a tab's files starts the agent on the same target; with no tab, on this PC.
  const agentHere = (tab: TerminalSession | undefined, agent: AgentCommand, folder: string) => {
    const place: TabPlace | undefined = tab
      ? placeOf(tab, git.savedProfile(tab))
      : terminal.pc && { kind: 'local', target: terminal.pc };
    if (place) git.agent.here(place, tab, agent, undefined, folder);
  };
  const favorite = (tab: TerminalSession | undefined, folder: string) => {
    const place = tab ? favoritePlaceOf(placeOf(tab, git.savedProfile(tab))) : thisPc;
    git.agent.tree.favorites.add({ place: place ?? thisPc, folder });
  };
  return (
    <>
      <div
        id="file-sidebar"
        className="sidebar-file-panel"
        role="tabpanel"
        aria-labelledby="sidebar-tab-files"
        hidden={view !== 'files'}
      >
        <SidebarFiles
          session={session}
          showConnections={showConnections}
          startAgent={startAgent}
          agentHere={agentHere}
          openChat={openChat}
          favorite={favorite}
          analyzeFolder={analyzeFolder}
          workspaceFolder={workspaceFolder}
          terminal={terminal}
          openFile={files.open}
        />
      </div>
      <div
        id="git-sidebar"
        className="sidebar-file-panel"
        role="tabpanel"
        aria-labelledby="sidebar-tab-git"
        hidden={view !== 'git'}
      >
        {/* Mounted only while open: its query lists every untracked file. */}
        {view === 'git' && (
          <FileHistoryHost
            session={session}
            openers={{
              openCommitFile: (file, origin, root, pinned) =>
                session && files.openCommitFile(session, file, origin, root, pinned),
              openCompare: (file, left, right, root, pinned) =>
                session && files.openCompare(session, file, left, right, root, pinned),
            }}
          >
            <GitView
              session={session}
              showConnections={showConnections}
              review={links.review(session)}
              worktrees={session && links.worktrees(session, terminal)}
              openFile={(path, pinned) => session && files.open(session, path, pinned)}
              openDiff={(row, root, pinned) =>
                session && files.openDiff(session, row, root, pinned)
              }
              openCommitFile={(file, origin, root, pinned) =>
                session && files.openCommitFile(session, file, origin, root, pinned)
              }
            />
          </FileHistoryHost>
        )}
      </div>
      <div
        id="api-sidebar"
        className="sidebar-file-panel"
        role="tabpanel"
        aria-labelledby="sidebar-tab-api"
        hidden={view !== 'api'}
      >
        {visible && view === 'api' && (
          <Suspense fallback={null}>
            <ApiSidebar
              activeItem={api.activeItem}
              tabActivation={api.tabActivation}
              originAccess={api.originAccess}
              openRequest={api.open}
              newRequest={api.actions.newRequest}
              openServerMeasurement={api.actions.openServerMeasurement}
              relocate={api.relocate}
              task={api.sidebarTask}
              handled={api.sidebarDone}
            />
          </Suspense>
        )}
      </div>
    </>
  );
}

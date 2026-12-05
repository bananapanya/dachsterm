import { tr, useLocale, useTranslation } from '../lib/i18n';
import { useFullscreen } from './useFullscreen';
import { Welcome } from './Welcome';
import { PlainTab } from './GroupTabBar';
import {
  focusActiveTerminal,
  focusSelectedTab,
  WorkspaceGrid,
  type CellState,
} from './WorkspaceGrid';
import { useWorkspaceLayout } from './useWorkspaceLayout';
import { useTabMenu } from './useTabMenu';
import { useAgentLaunch } from './useAgentLaunch';
import { useAppActions } from './useAppActions';
import { useHandoffRouter } from './useHandoffRouter';
import { folderTerminal } from './folderActions';
import { handoffPlaces } from './handoffPlaces';
import { useActivitySources } from './useActivitySources';
import { useAuthQueue } from './useAuthQueue';
import { HandoffContext } from '../lib/handoff';
import { shortcutOf } from './actionCatalog';
import { useWindowClose } from './useWindowClose';
import { useAgentBoard } from './useAgentBoard';
import { useNarrowViewport } from './useNarrowViewport';
import { SettingsDialog } from './SettingsDialog';
import { StatusBar } from './StatusBar';
import {
  allTabs,
  displayRoot,
  groups,
  tabKey,
  type GroupNode,
  type TabRef,
} from './workspaceLayout';
import { InputScopeControl, InputScopeMark } from '../features/terminal/InputScope';
import { useInputScope } from '../features/terminal/useInputScope';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useTheme } from '../themes/useTheme';
import {
  call,
  desktop,
  errorText,
  blankProfile,
  type Profile,
  type Snapshot,
  type Group,
} from '../lib/ipc';
import { SessionForm } from '../features/sessions/SessionForm';
import { TerminalSession, type LocalCatalog, type LocalTarget } from '../features/terminal/session';
import { SessionPane } from './SessionPane';
import { useInputPanes } from './inputPanes';
import { GroupDialog } from './GroupDialog';
import { useChatTabs } from './useChatTabs';
import { useReviewTabs } from './useReviewTabs';
import { useFileTabs } from './useFileTabs';
import { useToolTabs } from './useToolTabs';
import { useKubeTabs } from './useKubeTabs';
import { useVaultGate } from './useVaultGate';
import { tmuxCloseNotice } from './tmuxNotice';
import { ResizeHandle } from '../components/ResizeHandle';
import { SessionTab } from './SessionTab';
import { capabilities } from '../features/terminal/sessionKind';
import { SidebarViews } from './SidebarViews';
import { LocalPicker } from './LocalPicker';
import { PreviewTab, TerminalPreviewCell } from './TerminalPreviewCell';
import { RemoveSessionDialog } from './RemoveSessionDialog';
import { serverScope } from './serverScope';
import { useSessionBadges } from './SessionBadges';
import { TitleBar } from './TitleBar';
import { SidebarTabs, type SidebarView } from './SidebarTabs';
import { ConnectionTree, useFolded } from './ConnectionTree';
import { folderOf, localSession, placeOf, sessionKey, sessionRef, startLocal } from './tabOpening';
import type { LocalOpening, Opening, TabPlace } from './tabOpening';
import { HeaderActions, HeaderMenus } from './HeaderTools';
import { readSetting, saveSetting } from '../lib/saveSetting';
const GamePane = lazy(() => import('../features/games/GamePane'));
import { games, type GameId } from '../features/games/catalog';
export function App() {
  const theme = useTheme();
  const narrow = useNarrowViewport();
  const [snapshot, setSnapshot] = useState<Snapshot>({ profiles: [], groups: [] });
  const [localCatalog, setLocalCatalog] = useState<LocalCatalog>({ targets: [], warning: null });
  const [localLoading, setLocalLoading] = useState(desktop);
  const [localOpen, setLocalOpen] = useState(false);
  const tree = useFolded();
  const [sidebarOpen, setSidebarOpen] = useState(
    () => window.innerWidth > 700 && readSetting('dachsterm.sidebar') !== 'false',
  );
  // No tab survives a restart, so the file view would open empty.
  const [sidebarView, setSidebarView] = useState<SidebarView>('connections');
  const closeDrawer = () => window.innerWidth <= 700 && setSidebarOpen(false);
  // A new SSH connection shows its files, but a drawer must not cover a narrow window's terminal.
  const revealFiles = () => {
    setSidebarView('files');
    if (window.innerWidth > 700) setSidebarOpen(true);
  };
  const toggleSidebar = () =>
    fullscreen ? void showSidebar(sidebarView) : setSidebarOpen((v) => !v);
  const showSidebar = async (view: SidebarView, focusSearch = false) => {
    if (fullscreen) await toggleFullscreen();
    setSidebarView(view);
    setSidebarOpen(true);
    requestAnimationFrame(() => {
      if (focusSearch) searchInput.current?.focus();
      else document.getElementById(`sidebar-tab-${view}`)?.focus();
    });
  };
  const searchInput = useRef<HTMLInputElement>(null);
  const refreshLocal = useCallback(async () => {
    if (!desktop) return;
    setLocalLoading(true);
    try {
      setLocalCatalog(await call<LocalCatalog>('local_targets'));
    } catch (e) {
      setLocalCatalog((old) => ({ ...old, warning: errorText(e) }));
    } finally {
      setLocalLoading(false);
    }
  }, []);
  const language = useLocale();
  // Discovery is read-only and starts nothing. Shell names come in the display language.
  useEffect(() => void refreshLocal(), [refreshLocal, language]);
  useEffect(() => saveSetting('dachsterm.sidebar', String(sidebarOpen)), [sidebarOpen]);
  const workspace = useWorkspaceLayout();
  const { open: openWorkspaceTab } = workspace;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [gameTabs, setGameTabs] = useState<GameId[]>([]);
  const survivorClose = useRef<(() => boolean) | null>(null);
  const registerSurvivorClose = useCallback((close: (() => boolean) | null) => {
    survivorClose.current = close;
  }, []);
  const settleSurvivorBeforeClose = useCallback(() => {
    if (survivorClose.current && !survivorClose.current()) {
      openWorkspaceTab({ kind: 'game', id: 'survivor' });
      return false;
    }
    return true;
  }, [openWorkspaceTab]);
  const leaveGame = (id: GameId) => {
    workspace.leaveTab(tabKey({ kind: 'game', id }));
    focusSelectedTab();
  };
  const openGame = (id: GameId) => {
    setGameTabs((previous) => (previous.includes(id) ? previous : [...previous, id]));
    workspace.open({ kind: 'game', id });
    closeDrawer();
  };
  const closeGame = (id: GameId) => {
    if (id === 'survivor' && !settleSurvivorBeforeClose()) return;
    setGameTabs((previous) => previous.filter((game) => game !== id));
    workspace.close(tabKey({ kind: 'game', id }));
    if (activeGame === id) focusSelectedTab();
  };
  const [error, setError] = useState('');
  const { fullscreen, toggleFullscreen } = useFullscreen(setError);
  const vault = useVaultGate(setError);
  const [form, setForm] = useState<Profile | null>(null);
  const [group, setGroup] = useState<Group | null>(null);
  const [remove, setRemove] = useState<Profile | null>(null);
  const t = useTranslation();
  const auth = useAuthQueue(({ profile, session, opening }, value, remember) =>
    connect(profile, value, session, remember, opening),
  );
  const [tabs, setTabs] = useState<TerminalSession[]>([]);
  const [leftWidth, setLeftWidth] = useState(() =>
    Math.max(200, Math.min(420, Number(readSetting('dachsterm.leftWidth')) || 240)),
  );
  useEffect(() => saveSetting('dachsterm.leftWidth', String(leftWidth)), [leftWidth]);
  const [query, setQuery] = useState('');
  const refresh = useCallback(async () => {
    if (desktop) {
      try {
        const next = await call<Snapshot>('sessions');
        setSnapshot(next);
        if (next.credentialWarning) setError(next.credentialWarning);
      } catch (e) {
        setError(errorText(e));
      }
    }
  }, []);
  useEffect(() => {
    // SQLite is an external store; refresh sets state only after the IPC response.
    void refresh();
  }, [refresh]);
  async function action(command: string, args: Record<string, unknown>) {
    try {
      await call(command, args);
      await refresh();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }
  async function connect(
    profile: Profile,
    value: string | null,
    existing?: TerminalSession,
    remember = false,
    opening: Opening = {},
  ) {
    const retry = () => void connect(profile, null, existing, false, opening);
    if (value === null && profile.hasSecret && !(await vault.ready(retry))) return;
    closeDrawer();
    if (existing) {
      void existing.reconnect(value, profile, remember);
      workspace.open(sessionRef(existing));
      return;
    }
    const session = new TerminalSession(profile, theme, () => {
      void refresh();
      if (session.kind === 'ssh') revealFiles();
    });
    setTabs((previous) => [...previous, session]);
    workspace.open(sessionRef(session), opening.beside);
    agent.connect(session, value, remember, opening);
  }
  const agent = useAgentLaunch((p, o) => openTab(p, o), snapshot.profiles, localCatalog.targets);
  function openLocal(target: LocalTarget, at: LocalOpening = {}) {
    const session = localSession(target, at, theme);
    setTabs((previous) => [...previous, session]);
    workspace.open(sessionRef(session), at.beside);
    setLocalOpen(false);
    closeDrawer();
    void startLocal(session, at, (message) => {
      closeTab(session);
      setError(message);
    });
  }
  function requestConnect(profile: Profile, existing?: TerminalSession, opening?: Opening) {
    if (existing?.kind === 'pod') return void kubeTabs.reconnect(existing);
    if (existing?.kind === 'local') return void existing.reconnect(null, profile);
    if (profile.hasSecret || ['agent', 'interactive'].includes(profile.auth))
      connect(profile, null, existing, false, opening);
    else auth.ask({ profile, session: existing, opening });
  }
  async function detach(session: TerminalSession) {
    try {
      await call('detach_terminal', {
        id: session.connectionId,
        profile: session.profile,
        cols: session.terminal.cols,
        rows: session.terminal.rows,
      });
      session.release();
      setTabs((previous) => previous.filter((t) => t !== session));
      workspace.close(sessionKey(session));
    } catch (e) {
      setError(errorText(e));
    }
  }
  const savedProfile = (t: TerminalSession) =>
    snapshot.profiles.find((p) => p.id === t.profile.id) ?? t.profile;
  const reconnectTab = (t: TerminalSession) => requestConnect(savedProfile(t), t);
  function closeTab(session: TerminalSession) {
    session.dispose();
    const notice = tmuxCloseNotice(session.profile);
    if (notice) setError(notice);
    setTabs((previous) => previous.filter((t) => t !== session));
    workspace.close(sessionKey(session));
  }
  const closeKey = (key: string) => {
    const session = tabs.find((t) => sessionKey(t) === key);
    const game = games.find((g) => tabKey({ kind: 'game', id: g.id }) === key);
    if (session) closeTab(session);
    else if (game) closeGame(game.id);
    else if (![reviews, files, tools, chats].some((t) => t.close(key))) workspace.close(key);
  };
  /** A new tab on a saved connection or a shell of this PC; `opening.folder` is where it starts. */
  const openTab = (place: TabPlace, opening: Opening = {}) =>
    place.kind === 'local'
      ? openLocal(place.target, { ...opening, cluster: place.cluster })
      : requestConnect(place.profile, undefined, opening);
  const openLike = (t: TerminalSession, opening: Opening) =>
    openTab(placeOf(t, savedProfile(t)), opening);
  const folders = folderTerminal(openLike, workspace.open);
  const kubeTabs = useKubeTabs({ workspace, theme, tabs, setTabs, closeTab });
  const reviews = useReviewTabs({ workspace, sessions: tabs, narrow, chats: () => chats });
  const files = useFileTabs({ workspace, sessions: tabs, narrow, fail: setError });
  const tools = useToolTabs({
    workspace,
    profiles: snapshot.profiles,
    sessions: tabs,
    vaultReady: vault.ready,
    search: { files, folders, showFiles: () => void showSidebar('files'), openTab, reviews },
  });
  const focusedKey = workspace.focusedGroup.active;
  const focusedTab = workspace.focusedGroup.tabs.find((tab) => tabKey(tab) === focusedKey);
  const activeGame = focusedTab?.kind === 'game' ? focusedTab.id : null;
  const hasPreview = allTabs(workspace.layout.root).some((tab) => tab.kind === 'preview');
  const selected = tabs.find((t) => sessionKey(t) === focusedKey);
  const owner = selected ?? [files, tools, reviews].map((t) => t.owner(focusedKey)).find(Boolean);
  const chats = useChatTabs({ workspace, sessions: tabs, snapshot, follow: owner, openTab });
  const scope = serverScope(owner, chats.focusedProfile, tabs, snapshot.profiles);
  useWindowClose({
    confirm: async () => settleSurvivorBeforeClose() && files.confirmWindowClose(),
    blocked: () => !settleSurvivorBeforeClose() || files.hasUnsaved(),
    fail: setError,
  });
  const tabMenu = useTabMenu({
    workspace,
    narrow,
    sessionOf: (key) => tabs.find((t) => sessionKey(t) === key),
    actions: {
      split: (t, beside) => openLike(t, { beside, folder: folderOf(t) }),
      agent: (t, which, beside) => agent.here(placeOf(t, savedProfile(t)), t, which, beside),
      detach: (t) => void detach(t),
      review: (t) => reviews.open(t),
      server: tools.server,
      reconnect: reconnectTab,
      close: closeKey,
      files,
      chat: chats.menu,
    },
  });
  const agents = useAgentBoard({ tabs, chats, selected, open: workspace.open, fail: setError });
  const activeSession = (group: GroupNode) => tabs.find((t) => sessionKey(t) === group.active);
  // Only panes on screen take part: zoom and a narrow window leave one group in view.
  const input = useInputScope(
    useInputPanes(
      groups(displayRoot(workspace.layout, { zoomed: workspace.zoomed, narrow })),
      activeSession,
    ),
  );
  const actions = useAppActions({
    context: {
      narrow,
      selected,
      workspace,
      fullscreen: { toggle: () => void toggleFullscreen() },
      sidebar: { toggle: toggleSidebar, show: (view, search) => void showSidebar(view, search) },
      reviews,
      servers: { open: tools.server },
      chats,
      input,
      agents,
      split: (t, beside) => openLike(t, { beside, folder: folderOf(t) }),
      folders,
      arranged: focusActiveTerminal,
      tool: (id) => tools.open(id, scope),
      search: tools.search,
      game: openGame,
      open: {
        local: () => setLocalOpen(true),
        newConnection: () => setForm(blankProfile()),
        settings: () => setSettingsOpen(true),
        editor: files.pickDocument,
      },
    },
    keptByContent: files.keepsShortcut,
    closeTab: tabMenu.closeFocused,
    sessions: tabs,
    store: { profiles: snapshot.profiles, refresh },
    tabs: { openTab, locals: localCatalog.targets, workspace, chats },
    palette: () => ({
      profiles: snapshot.profiles,
      connect: (p) => requestConnect(p),
      locals: localCatalog.targets,
      openLocal: (target) => openLocal(target),
      sessions: tabs,
      tabTitle: (key) => [reviews, files, tools, chats].map((t) => t.title(key)).find(Boolean),
      chats: chats.tree.recent,
      server: scope,
    }),
  });
  const handoff = useHandoffRouter(
    {
      ...actions.handoffTargets,
      ...tools.handoffTargets,
      ...handoffPlaces({
        workspace,
        sessions: tabs,
        showSidebar: (view) => void showSidebar(view),
        tunnels: () => actions.runAction('tool.tunnels'),
      }),
    },
    setError,
  );
  useActivitySources(tabs);
  const tunnels = () => actions.runAction('tool.tunnels');
  const badges = useSessionBadges({ workspace, tabs, chats: chats.places, closeDrawer, tunnels });
  const renderTab = (tab: TabRef, group: GroupNode) => {
    const key = tabKey(tab);
    const active = group.active === key;
    const select = () => workspace.select(group.id, key);
    if (tab.kind === 'session') {
      const session = tabs.find((t) => t.tabId === tab.tabId);
      return (
        session && (
          <SessionTab
            session={session}
            active={active}
            select={select}
            close={() => closeTab(session)}
          />
        )
      );
    }
    if (tab.kind === 'review') return reviews.renderTab(tab, active, select);
    if (tab.kind === 'tool' || tab.kind === 'server') return tools.renderTab(tab, active, select);
    if (tab.kind === 'file' || tab.kind === 'diff') return files.renderTab(tab, active, select);
    if (tab.kind === 'chat') return chats.renderTab(tab, active, select);
    if (tab.kind === 'preview')
      return <PreviewTab tabKey={key} active={active} select={select} close={workspace.close} />;
    return (
      <PlainTab
        tabKey={key}
        id={`game-tab-${tab.id}`}
        controls={`game-panel-${tab.id}`}
        title={games.find((game) => game.id === tab.id)?.title ?? ''}
        active={active}
        select={select}
        close={() => closeGame(tab.id)}
      />
    );
  };
  const renderCell = (tab: TabRef, { visible, focused }: CellState) => {
    if (tab.kind === 'review') return reviews.renderCell(tab);
    if (tab.kind === 'chat') return chats.renderCell(tab);
    if (tab.kind === 'tool' || tab.kind === 'server') return tools.renderCell(tab, visible);
    if (tab.kind === 'file' || tab.kind === 'diff') return files.renderCell(tab);
    if (tab.kind === 'preview') return <TerminalPreviewCell theme={theme} />;
    if (tab.kind === 'game')
      return (
        <Suspense fallback={visible ? <p>{tr('app.app.preparing')}</p> : null}>
          <GamePane
            game={tab.id}
            visible={visible}
            active={focused}
            leave={() => leaveGame(tab.id)}
            registerSurvivorClose={registerSurvivorClose}
          />
        </Suspense>
      );
    const session = tabs.find((t) => t.tabId === tab.tabId);
    if (!session) return null;
    return (
      <SessionPane
        session={session}
        focused={focused}
        active={visible}
        theme={theme}
        open={(path, pinned) => files.open(session, path, pinned)}
        reconnect={() => reconnectTab(session)}
        close={() => closeTab(session)}
        openPodTerminal={(request) => kubeTabs.open(session, request)}
      />
    );
  };
  return (
    <HandoffContext value={handoff}>
      <div className={`app-shell ${fullscreen ? 'terminal-fullscreen' : ''}`}>
        <a className="skip-link" href="#workspace">
          {tr('app.app.moveToWorkspace')}
        </a>
        {fullscreen && (!tabs.length || activeGame) && (
          <button className="fullscreen-exit" onClick={() => void toggleFullscreen()}>
            {tr('app.app.exitFullscreenF11')}
          </button>
        )}
        <TitleBar fail={setError} end={<HeaderActions run={actions.run} chat={chats.launcher} />}>
          <HeaderMenus
            sidebarOpen={sidebarOpen}
            toggleSidebar={toggleSidebar}
            run={actions.runAction}
            activeTool={focusedTab?.kind === 'tool' ? focusedTab.id : null}
            activeGame={activeGame}
            preview={() => workspace.open({ kind: 'preview' })}
          />
        </TitleBar>
        {error && (
          <div className="app-error" role="alert">
            {error}
            <button onClick={() => setError('')} aria-label={tr('app.app.closeError')}>
              ×
            </button>
          </div>
        )}
        <div
          className={`workspace-grid unified-workspace ${sidebarOpen ? '' : 'sidebar-hidden'}`}
          style={{ '--sidebar-width': `${leftWidth}px` } as React.CSSProperties}
        >
          {sidebarOpen && (
            <button
              className="sidebar-backdrop"
              aria-label={tr('app.app.closeSidebar')}
              onClick={() => setSidebarOpen(false)}
            />
          )}
          <div
            id="workspace-sidebar"
            className="workspace-sidebar"
            hidden={!sidebarOpen}
            onKeyDown={(e) => {
              if (
                e.key === 'Escape' &&
                window.innerWidth <= 700 &&
                !document.querySelector('dialog[open]')
              ) {
                e.stopPropagation();
                setSidebarOpen(false);
                document.querySelector<HTMLElement>('[aria-controls="workspace-sidebar"]')?.focus();
              }
            }}
          >
            <SidebarTabs view={sidebarView} choose={setSidebarView} />
            <aside
              id="session-sidebar"
              className="sessions connections-view"
              aria-label={t('tree.browse')}
              hidden={sidebarView !== 'connections'}
            >
              <div className="sidebar-search">
                <input
                  ref={searchInput}
                  type="search"
                  aria-label={t('tree.search')}
                  placeholder={t('tree.searchHint', { shortcut: shortcutOf('connection.search') })}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <div className="connections-scroll">
                <ConnectionTree
                  profiles={snapshot.profiles}
                  groups={snapshot.groups}
                  query={query}
                  local={localCatalog}
                  localLoading={localLoading}
                  folded={tree.folded}
                  toggle={tree.toggle}
                  actions={{
                    connect: (p) => requestConnect(p),
                    agents: agent.tree,
                    chats: chats.tree,
                    edit: setForm,
                    toggleFavorite: (p) =>
                      void action('save_session', {
                        profile: { ...p, favorite: !p.favorite },
                        secretAction: 'keep',
                        secret: null,
                      }),
                    duplicate: (p) => void action('duplicate_session', { id: p.id }),
                    remove: setRemove,
                    newConnection: (groupId) =>
                      setForm({ ...blankProfile(), groupId: groupId ?? null }),
                    newGroup: (parentId) => setGroup({ id: '', name: '', parentId }),
                    editGroup: setGroup,
                    openLocal: (target, cluster) => openLocal(target, { cluster }),
                    pickLocal: () => setLocalOpen(true),
                    refreshLocal: () => void refreshLocal(),
                    badges,
                  }}
                />
              </div>
            </aside>
            <SidebarViews
              view={sidebarView}
              session={owner}
              showConnections={() => setSidebarView('connections')}
              startAgent={(folder) => owner && agent.ask(savedProfile(owner), folder)}
              openChat={(folder) => owner && chats.openFrom(owner, folder)}
              terminal={folders}
              git={{ tabs, reviews, agent, workspace, tools, savedProfile }}
              analyzeFolder={(path) => owner && tools.server(owner, path)}
              workspaceFolder={actions.workspaceFolder}
              files={files}
            />
          </div>
          {sidebarOpen && (
            <ResizeHandle
              value={leftWidth}
              min={200}
              max={420}
              onChange={setLeftWidth}
              label={tr('app.app.sidebarWidth')}
            />
          )}
          <main id="workspace" tabIndex={-1} inert={narrow && sidebarOpen && !fullscreen}>
            <WorkspaceGrid
              workspace={workspace}
              narrow={narrow}
              order={[
                ...tabs.map(sessionRef),
                ...(hasPreview ? [{ kind: 'preview' } as const] : []),
                ...gameTabs.map((id) => ({ kind: 'game', id }) as const),
                ...reviews.order,
                ...chats.order,
                ...files.order,
                ...tools.order,
              ]}
              renderTab={renderTab}
              renderCell={renderCell}
              detach={(key) => {
                const session = tabs.find((t) => sessionKey(t) === key);
                if (session && capabilities(session).detach) void detach(session);
              }}
              openMenu={tabMenu.open}
              cellClass={(tab) =>
                tabs.some(
                  (t) =>
                    sessionKey(t) === tabKey(tab) && input.status.selected.includes(t.connectionId),
                )
                  ? 'broadcast-target'
                  : ''
              }
              groupMark={(group) => (
                <InputScopeMark
                  input={input}
                  connectionId={activeSession(group)?.connectionId}
                  name={activeSession(group)?.profile.name ?? ''}
                />
              )}
              start={
                tabs.length || hasPreview || tools.order.length
                  ? undefined
                  : {
                      tab: (active, select) => (
                        <PlainTab title={t('welcome.tab')} active={active} select={select} />
                      ),
                      page: (
                        <Welcome
                          newConnection={() => setForm(blankProfile())}
                          openLocal={() => setLocalOpen(true)}
                          showRecent={() => {
                            tree.unfold('recent');
                            void showSidebar('connections');
                          }}
                        />
                      ),
                    }
              }
            />
          </main>
        </div>
        <StatusBar
          session={activeGame ? undefined : owner}
          file={files.status(focusedTab)}
          game={games.find((game) => game.id === activeGame)?.title}
          sending={input.sending}
          input={tabs.length > 0 && <InputScopeControl input={input} />}
          agents={agents}
          showGit={() => void showSidebar('git')}
        />
        {tabMenu.element}
        {files.dialog}
        {localOpen && (
          <LocalPicker
            catalog={localCatalog}
            loading={localLoading}
            open={(target) => openLocal(target)}
            refresh={() => void refreshLocal()}
            close={() => setLocalOpen(false)}
          />
        )}
        {actions.dialogs}
        {vault.dialog}
        {agent.dialogs}
        {chats.dialog}
        <SettingsDialog
          open={settingsOpen}
          setOpen={setSettingsOpen}
          snapshot={snapshot}
          session={selected}
          changed={() => void refresh()}
        />
        {form && (
          <SessionForm
            initial={form}
            profiles={snapshot.profiles}
            groups={snapshot.groups}
            close={() => setForm(null)}
            saved={(p, start, value) => {
              setForm(null);
              void refresh();
              if (start) {
                if (value !== null || p.hasSecret || p.auth !== 'password') connect(p, value);
                else requestConnect(p);
              }
            }}
          />
        )}
        {auth.dialog}
        {group && (
          <GroupDialog group={group} setGroup={setGroup} snapshot={snapshot} action={action} />
        )}
        {remove && (
          <RemoveSessionDialog
            profile={remove}
            remove={() => action('delete_session', { id: remove.id })}
            close={() => setRemove(null)}
          />
        )}
      </div>
    </HandoffContext>
  );
}

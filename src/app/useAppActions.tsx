import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { LazySshKeyDialog } from '../components/NewSshKey';
import { CommandPanel } from '../features/terminal/CommandPanel';
import type { TerminalSession } from '../features/terminal/session';
import { ForwardPortDialog } from '../features/tunnels/ForwardPortDialog';
import { TunnelPanel } from '../features/tunnels/TunnelPanel';
import type { HandoffOf, HandoffPort } from '../lib/handoff';
import { tr } from '../lib/i18n';
import type { Profile } from '../lib/ipc';
import { actionEntries, actionFor, type ActionContext, type ActionId } from './actionCatalog';
import { useAppShortcuts, type AppShortcut } from './appShortcuts';
import { showActivity } from './ActivityList';
import { CommandPalette } from './CommandPalette';
import { findFilesItem } from './fileActions';
import { paletteItems, type PaletteSources } from './paletteItems';
import type { ChatShortcuts } from './RecentChats';
import type { ServerLinks } from './serverItems';
import { ShortcutList } from './ShortcutList';
import { sessionRef } from './tabOpening';
import { tunnelTerminal } from './tunnelTerminal';
import { useNamedWorkspaces, type NamedWorkspaceSources } from './useNamedWorkspaces';
import { workspaceItems } from './workspaceItems';
import { sessionSource } from '../features/terminal/sessionKind';
import { requestAddressGo } from '../lib/addressRequest';
import { fileHistoryShown, subscribeFileHistory } from '../lib/fileHistoryRequest';
import type { HandoffTargets } from './useHandoffRouter';
import { focusActiveTerminal } from './WorkspaceGrid';

const KeyInstallDialog = lazy(() => import('../features/keyInstall/KeyInstallDialog'));

type PanelName = 'commands' | 'tunnels' | 'help' | 'palette' | 'sshKey';
type Panel =
  | { kind: 'commands'; snippet?: string }
  | { kind: Exclude<PanelName, 'commands'> }
  | HandoffOf<'installKey'>
  | { kind: 'forwardPort'; session: TerminalSession; sent?: { host: string; port: number } };

/**
 * Runs the app actions from their keys, the title bar and the palette, and holds the panels only
 * they open. What each action does is in `actionCatalog.ts`.
 */
export function useAppActions({
  context,
  keptByContent,
  closeTab,
  sessions,
  store: { profiles, refresh },
  palette,
  tabs,
}: {
  context: Omit<ActionContext, 'open'> & {
    open: Omit<ActionContext['open'], PanelName | 'activity'>;
    /** Chats also take drafts handed to them, and open on a server after asking for a folder. */
    chats: Pick<HandoffTargets, 'askAgent'> & { tree: Pick<ChatShortcuts, 'ask'> };
  };
  /** A shortcut the focused content uses itself right now. */
  keptByContent: (shortcut: AppShortcut) => boolean;
  /** False when there was no tab to close. */
  closeTab: () => boolean;
  sessions: TerminalSession[];
  /** The saved sessions, and reading them again after a panel changed one. */
  store: { profiles: Profile[]; refresh: () => Promise<void> };
  /** Read only while the palette is open. */
  palette: () => Omit<PaletteSources, 'openSnippet'>;
  /** How named workspaces open their tabs again. */
  tabs: Pick<NamedWorkspaceSources, 'openTab' | 'locals' | 'workspace' | 'chats' | 'detach'>;
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const named = useNamedWorkspaces({ ...tabs, sessions, profiles });
  const { refresh: refreshNamed } = named;
  useEffect(() => {
    // The palette lists the saved workspaces as they are when it opens.
    if (panel?.kind === 'palette') void refreshNamed();
  }, [panel?.kind, refreshNamed]);
  // A file's history (GV.4) shows in the Git view, so asking for one brings that view forward.
  const showGit = useRef(() => context.sidebar.show('git'));
  useEffect(() => {
    showGit.current = () => context.sidebar.show('git');
  });
  useEffect(
    () =>
      subscribeFileHistory(() => {
        if (fileHistoryShown()) showGit.current();
      }),
    [],
  );
  const show = (kind: Exclude<PanelName, 'commands'>) => () => setPanel({ kind });
  const full: ActionContext = {
    ...context,
    open: {
      ...context.open,
      commands: () => setPanel({ kind: 'commands' }),
      tunnels: show('tunnels'),
      help: show('help'),
      palette: show('palette'),
      sshKey: show('sshKey'),
      activity: showActivity,
    },
  };
  const run = (shortcut: AppShortcut) => {
    const entry = actionFor(shortcut);
    // A blocked action did nothing before it had a reason to give, and the keys stay quiet.
    if (entry && !entry.blocked?.(full)) entry.run(full);
  };
  /** For the menus that list actions without a key of their own. */
  const runAction = (id: ActionId) => {
    const entry = actionEntries.find((e) => e.id === id);
    if (entry && !entry.blocked?.(full)) entry.run(full);
  };
  useAppShortcuts(keptByContent, run, closeTab);
  const close = () => setPanel(null);
  const { selected } = context;
  /** Where the palette's server items go (IX.8). */
  const serverLinks = (handoff: HandoffPort): ServerLinks => ({
    focused: (terminal) => terminal === selected,
    showTab: (terminal) => {
      context.workspace.open(sessionRef(terminal));
      focusActiveTerminal();
    },
    showFiles: () => context.sidebar.show('files'),
    search: context.search,
    chat: context.chats.tree.ask,
    review: context.reviews.open,
    forwardPort: (session) => setPanel({ kind: 'forwardPort', session }),
    portOpen: (host) => handoff.send({ kind: 'portOpenCheck', host, profileId: null }),
  });
  return {
    run,
    runAction,
    /** The tab menu's two workspace items. */
    workspaces: (which: 'save' | 'list') => (which === 'save' ? named.save() : named.list()),
    /** What a folder's menu offers for the open workspace's named folders. */
    workspaceFolder: named.folderMenu,
    /** The router's targets this hook has: the saved sessions, and the handoffs ending in a panel. */
    handoffTargets: {
      profiles,
      installKey: (handoff: HandoffOf<'installKey'>) => setPanel(handoff),
      forwardPort: ({ profileId, host, port }: HandoffOf<'forwardPort'>) => {
        const saved = profiles.find((p) => p.id === profileId);
        const session = saved && tunnelTerminal(sessions, saved);
        if (session) setPanel({ kind: 'forwardPort', session, sent: { host, port } });
        return !!session;
      },
      askAgent: context.chats.askAgent,
    },
    dialogs: (
      <>
        {named.dialogs}
        {panel?.kind === 'palette' && (
          <CommandPalette
            items={(snippets, handoff) =>
              paletteItems(
                full,
                {
                  ...palette(),
                  openSnippet: (snippet) => setPanel({ kind: 'commands', snippet }),
                  workspaces: [
                    ...workspaceItems(named),
                    ...named.folderItems((tab, folder) => {
                      context.workspace.open(sessionRef(tab));
                      context.sidebar.show('files');
                      const source = sessionSource(tab);
                      if (source) requestAddressGo(source, folder.path);
                    }),
                  ],
                },
                snippets,
                serverLinks(handoff),
              )
            }
            findFiles={(mode, text) => findFilesItem(full, mode, text)}
            close={close}
          />
        )}
        {panel?.kind === 'commands' && (
          <CommandPanel
            sessions={sessions}
            active={selected?.tabId}
            snippet={panel.snippet}
            close={close}
          />
        )}
        {panel?.kind === 'help' && (
          <Dialog
            title={tr('app.app.keyboardShortcuts')}
            description={tr('app.app.shortcutsDoNotWorkWhen')}
            size="small"
            close={close}
          >
            <ShortcutList />
          </Dialog>
        )}
        {panel?.kind === 'tunnels' && (
          <TunnelPanel
            // Tunnels run over an SSH connection, which a pod or local shell tab does not have.
            session={selected?.kind === 'pod' || selected?.kind === 'local' ? undefined : selected}
            sessions={sessions}
            profiles={profiles}
            close={close}
          />
        )}
        {panel?.kind === 'sshKey' && <LazySshKeyDialog close={close} />}
        {panel?.kind === 'forwardPort' && (
          <ForwardPortDialog session={panel.session} sent={panel.sent} close={close} />
        )}
        {panel?.kind === 'installKey' && (
          <Suspense fallback={null}>
            <KeyInstallDialog
              keyPath={panel.keyPath}
              profileId={panel.profileId}
              profiles={profiles}
              saved={refresh}
              close={close}
            />
          </Suspense>
        )}
      </>
    ),
  };
}

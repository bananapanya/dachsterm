import { tr } from '../lib/i18n';
import { useState } from 'react';
import { ContextMenu, type MenuPoint, type MenuRequest } from '../components/ContextMenu';
import { kubeMenu } from '../features/kube/kubeModel';
import type { HandoffOf } from '../lib/handoff';
import { call, errorText } from '../lib/ipc';
import { askFromTab, asksAgent, selectionDraft } from '../features/terminal/agentDraft';
import { highlightLibrary } from '../features/terminal/highlightStore';
import { isRecording, logStatusOf } from '../features/terminal/logStatus';
import type { TerminalSession } from '../features/terminal/session';
import { capabilities } from '../features/terminal/sessionKind';
import { tabMenuEntries, type TabCommand } from './tabMenu';
import { reviewable } from './useReviewTabs';
import type { Beside, Workspace } from './useWorkspaceLayout';
import { allTabs, groupOfTab, groups, tabKey, type Preset } from './workspaceLayout';

export type TabActions = {
  /** Opens the same target again beside the group: a new connection and a new shell. */
  split: (session: TerminalSession, beside: Beside) => void;
  detach: (session: TerminalSession) => void;
  /** Opens the change review of the session's repository beside it. */
  server: (session: TerminalSession) => void;
  review: (session: TerminalSession) => void;
  reconnect: (session: TerminalSession) => void;
  /** Closes any tab by its key, with the checks each kind needs. */
  close: (key: string) => void;
  /** File tabs, which can read their file again. */
  files: { reloadable: (key: string) => boolean; reload: (key: string) => void };
  /**
   * Chat tabs, which can open another chat in the same place and copy their conversation, and
   * chats that take a terminal's selection as a draft.
   */
  chat: {
    owns: (key: string) => boolean;
    again: (key: string) => void;
    copy: (key: string) => void;
    terminal: (key: string) => boolean | null;
    toTerminal: (key: string) => void;
    window: (key: string) => boolean;
    toWindow: (key: string) => void;
    ask: (handoff: HandoffOf<'askAgent'>) => void;
  };
  /** After the window's tabs were laid out again, to put focus back on a terminal. */
  arranged: () => void;
  /** Named workspaces: save the window's layout, or open the list of saved ones. */
  workspaces: (which: 'save' | 'list') => void;
};

/** The tab header menu, shared by right-click, Shift+F10, the menu key and the ⋯ button. */
export function useTabMenu({
  workspace,
  narrow,
  sessionOf,
  actions,
}: {
  workspace: Workspace;
  narrow: boolean;
  sessionOf: (key: string) => TerminalSession | undefined;
  actions: TabActions;
}) {
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const arrange = () =>
    Object.fromEntries(
      (['columns', 'rows', 'grid', 'single'] as Preset[]).map((preset) => [
        preset,
        () => {
          workspace.preset(preset);
          actions.arranged();
        },
      ]),
    ) as Record<Preset, () => void>;
  const open = (key: string, at: MenuPoint) => {
    const group = groupOfTab(workspace.layout.root, key);
    if (!group) return;
    const session = sessionOf(key);
    const status = session?.snapshot().status;
    const select = () => workspace.select(group.id, key);
    const run: Record<TabCommand, () => void> = {
      search: () => {
        select();
        session?.view.set({ search: true });
      },
      askSelection: () => {
        if (!session) return;
        const sent = askFromTab(session, selectionDraft(session.terminal.getSelection()));
        try {
          if (sent) actions.chat.ask(sent);
        } catch (e) {
          session.notice(errorText(e));
        }
      },
      log: () => {
        select();
        session?.view.set({ log: true });
      },
      guide: () => {
        select();
        session?.view.set({ guide: true });
      },
      highlight: () => session?.highlighter.setEnabled(!session.highlighter.enabled),
      sendBreak: () =>
        session &&
        void call('terminal_send_break', { id: session.connectionId }).then(
          () => session.notice(tr('app.useTabMenu.breakSent')),
          (e) => session.notice(errorText(e)),
        ),
      server: () => session && actions.server(session),
      review: () => session && actions.review(session),
      splitRight: () => session && actions.split(session, { groupId: group.id, side: 'right' }),
      splitDown: () => session && actions.split(session, { groupId: group.id, side: 'bottom' }),
      zoom: () => {
        select();
        workspace.toggleZoom();
      },
      detach: () => session && actions.detach(session),
      disconnect: () => void session?.disconnect(),
      reconnect: () => session && actions.reconnect(session),
      close: () => actions.close(key),
      reload: () => actions.files.reload(key),
      newChat: () => actions.chat.again(key),
      copyChat: () => actions.chat.copy(key),
      chatTerminal: () => actions.chat.toTerminal(key),
      chatWindow: () => actions.chat.toWindow(key),
      kube: () => {
        select();
        if (session) session.view.set({ kube: !session.view.snapshot().kube, kubeTerminal: false });
      },
      ...arrange(),
      saveWorkspace: () => actions.workspaces('save'),
      openWorkspace: () => actions.workspaces('list'),
      closeOthers: () =>
        group.tabs.map(tabKey).forEach((other) => {
          if (other !== key) actions.close(other);
        }),
    };
    const can = session ? capabilities(session) : null;
    const entries = tabMenuEntries({
      capabilities: can,
      selection: session && asksAgent(session) ? session.terminal.hasSelection() : null,
      kube:
        session && can?.kube
          ? kubeMenu(session.profile.workspace, session.view.snapshot().kube)
          : null,
      reload: actions.files.reloadable(key),
      chat: actions.chat.owns(key),
      chatTerminal: actions.chat.terminal(key),
      chatWindow: actions.chat.owns(key) ? actions.chat.window(key) : null,

      server: session?.kind === 'ssh' && status === 'connected',
      review: reviewable(session),
      connection: !session ? null : ['closed', 'error'].includes(status!) ? 'ended' : 'live',
      recording: !!session && isRecording(logStatusOf(session.connectionId)),
      // Read only from a tab with a terminal: asking an FTP tab would make it an xterm (U4).
      highlight:
        session && can?.terminal && highlightLibrary().items.length
          ? session.highlighter.enabled
          : null,
      groupCount: groups(workspace.layout.root).length,
      zoomed: workspace.zoomed,
      otherTabs: group.tabs.length - 1,
      tabCount: allTabs(workspace.layout.root).length,
      narrow,
    });
    setMenu({
      at,
      items: entries.map((entry) => ({ ...entry, run: run[entry.command] })),
    });
  };
  const element = menu && (
    <ContextMenu
      label={tr('app.useTabMenu.tabMenu')}
      at={menu.at}
      items={menu.items}
      close={() => setMenu(null)}
    />
  );
  /** The tab menu's Close for the focused tab, for Command+W. False when no tab is open. */
  const closeFocused = () => {
    const key = workspace.focusedGroup.active;
    if (key) actions.close(key);
    return !!key;
  };
  return { open, element, closeFocused };
}

import { tr } from '../lib/i18n';
import { useState } from 'react';
import { ContextMenu, type MenuPoint, type MenuRequest } from '../components/ContextMenu';
import { AgentHookDialog } from '../features/agentMonitor/AgentHookDialog';
import { hookMachineName, type HookRequest } from '../features/agentMonitor/agentHooks';
import { kubeMenu } from '../features/kube/kubeModel';
import type { HandoffOf } from '../lib/handoff';
import { call, errorText } from '../lib/ipc';
import { askFromTab, asksAgent, selectionDraft } from '../features/terminal/agentDraft';
import { highlightLibrary } from '../features/terminal/highlightStore';
import { isRecording, logStatusOf } from '../features/terminal/logStatus';
import type { TerminalSession } from '../features/terminal/session';
import { capabilities } from '../features/terminal/sessionKind';
import { tabMachine } from './agentSources';
import { tabMenuEntries, type TabCommand } from './tabMenu';
import { reviewable } from './useReviewTabs';
import type { AgentCommand } from '../features/agents/agentHere';
import type { Beside, Workspace } from './useWorkspaceLayout';
import { groupOfTab, tabKey } from './workspaceLayout';

export type TabActions = {
  /**
   * Opens the same target again in the folder the tab's shell is in, as a new connection and a new
   * shell: beside the group, or as a tab of the focused group.
   */
  split: (session: TerminalSession, beside?: Beside) => void;
  /** Asks how to start the agent, then starts it the same way as `split`. */
  agent: (session: TerminalSession, agent: AgentCommand, beside?: Beside) => void;
  detach: (session: TerminalSession) => void;
  /** Opens the change review of the session's repository beside it. */
  server: (session: TerminalSession) => void;
  review: (session: TerminalSession) => void;
  reconnect: (session: TerminalSession) => void;
  /** Closes any tab by its key, with the checks each kind needs. */
  close: (key: string) => void;
  closeGroup: (keys: string[]) => void;
  /** File tabs, which can read their file again and show its Git history. */
  files: {
    reloadable: (key: string) => boolean;
    reload: (key: string) => void;
    history: (key: string) => (() => void) | null;
  };
  /**
   * Chat tabs, which can open another chat in the same place and copy their conversation, and
   * chats that take a terminal's selection as a draft.
   */
  chat: {
    owns: (key: string) => boolean;
    again: (key: string) => void;
    find: (key: string) => void;
    copy: (key: string) => void;
    terminal: (key: string) => boolean | null;
    toTerminal: (key: string) => void;
    window: (key: string) => boolean;
    toWindow: (key: string) => void;
    ask: (handoff: HandoffOf<'askAgent'>) => void;
  };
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
  const [hooks, setHooks] = useState<HookRequest | null>(null);
  const itemsOf = (key: string) => {
    const group = groupOfTab(workspace.layout.root, key);
    if (!group) return [];
    const session = sessionOf(key);
    const status = session?.snapshot().status;
    const select = () => workspace.select(group.id, key);
    const right = { groupId: group.id, side: 'right' } as const;
    // A narrow window shows one group, so an agent opens as a tab there.
    const startAgent = (agent: AgentCommand) => {
      if (narrow) select();
      if (session) actions.agent(session, agent, narrow ? undefined : right);
    };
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
      newHere: () => {
        select();
        if (session) actions.split(session);
      },
      splitRight: () => session && actions.split(session, right),
      claude: () => startAgent('claude'),
      codex: () => startAgent('codex'),
      agentHooks: () => {
        const machine = session && tabMachine(session);
        if (machine)
          setHooks({ machine, name: hookMachineName({ id: machine, name: session.profile.name }) });
      },
      detach: () => session && actions.detach(session),
      disconnect: () => void session?.disconnect(),
      reconnect: () => session && actions.reconnect(session),
      close: () => actions.close(key),
      reload: () => actions.files.reload(key),
      fileHistory: () => actions.files.history(key)?.(),
      newChat: () => actions.chat.again(key),
      findChat: () => {
        select();
        actions.chat.find(key);
      },
      copyChat: () => actions.chat.copy(key),
      chatTerminal: () => actions.chat.toTerminal(key),
      chatWindow: () => actions.chat.toWindow(key),
      kube: () => {
        select();
        if (session) session.view.set({ kube: !session.view.snapshot().kube, kubeTerminal: false });
      },
      closeOthers: () =>
        actions.closeGroup(group.tabs.map(tabKey).filter((other) => other !== key)),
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
      history: !!actions.files.history(key),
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
      agents: session?.kind === 'ssh' || session?.kind === 'local',
      agentHooks: !!session && status === 'connected' && tabMachine(session) !== null,
      otherTabs: group.tabs.length - 1,
      narrow,
    });
    return entries.map((entry) => ({ ...entry, run: run[entry.command] }));
  };
  const open = (key: string, at: MenuPoint) => {
    const items = itemsOf(key);
    if (items.length) setMenu({ at, items });
  };
  /** The focused tab's menu, which the palette lists too. */
  const focusedItems = () => itemsOf(workspace.focusedGroup.active ?? '');
  const element = (
    <>
      {menu && (
        <ContextMenu
          label={tr('app.useTabMenu.tabMenu')}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
      {hooks && <AgentHookDialog request={hooks} close={() => setHooks(null)} />}
    </>
  );
  /** The tab menu's Close for the focused tab, for Command+W. False when no tab is open. */
  const closeFocused = () => {
    const key = workspace.focusedGroup.active;
    if (key) actions.close(key);
    return !!key;
  };
  return { open, element, closeFocused, focusedItems };
}

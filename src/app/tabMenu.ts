import { tr } from '../lib/i18n';
import type { KubeMenu } from '../features/kube/kubeModel';
import type { SessionCapabilities } from '../features/terminal/sessionKind';
import { modKey } from '../lib/platform';
import { shortcutOf } from './actionCatalog';

export type TabCommand =
  | 'search'
  | 'askSelection'
  | 'log'
  | 'guide'
  | 'highlight'
  | 'sendBreak'
  | 'server'
  | 'review'
  | 'newHere'
  | 'splitRight'
  | 'claude'
  | 'codex'
  | 'agentHooks'
  | 'detach'
  | 'disconnect'
  | 'reconnect'
  | 'close'
  | 'closeOthers'
  | 'reload'
  | 'fileHistory'
  | 'kube'
  | 'newChat'
  | 'findChat'
  | 'copyChat'
  | 'chatTerminal'
  | 'chatWindow';
export type TabMenuState = {
  /** What the tab's session supports, or null for a game or the preview. */
  capabilities: SessionCapabilities | null;
  /** A terminal whose chat can take its selection: whether text is selected, or null for none. */
  selection?: boolean | null;
  /** What the menu can do with the Kubernetes workspace, when the session has one. */
  kube?: KubeMenu | null;
  /** A file tab, which can read its file again. */
  reload?: boolean;
  /** A file tab whose file can show its Git history (GV.4). */
  history?: boolean;
  /** An agent chat, which can open another chat in the same place or copy its conversation. */
  chat?: boolean;
  /** A server chat that can go on in a terminal: false during a turn, null for other tabs. */
  chatTerminal?: boolean | null;
  /** A chat that can move to a window of its own: false while it starts, null for other tabs. */
  chatWindow?: boolean | null;
  /** Change review: null when the tab has none (not SSH), false while it cannot open yet. */
  review: boolean | null;
  server?: boolean;
  /** The state of the tab's connection, or null for a tab without one. */
  connection: 'live' | 'ended' | null;
  recording: boolean;
  /** Highlight rules run in this tab, or null when no rule exists or the tab has no terminal. */
  highlight?: boolean | null;
  /** A shell where a CLI agent can start in a new tab: SSH or one of this PC's shells. */
  agents?: boolean;
  /** A connected shell whose machine can take the agent status hooks (AW.1). */
  agentHooks?: boolean;
  /** Other tabs in the same group. */
  otherTabs: number;
  /** A narrow window shows one group, so it cannot split. */
  narrow: boolean;
};
export type TabMenuEntry = {
  command: TabCommand;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  separated?: boolean;
};

/** The tab header menu: actions on the tab's own view, its place in the layout, and its life. */
export function tabMenuEntries(state: TabMenuState): TabMenuEntry[] {
  const can = state.capabilities;
  const view: TabMenuEntry[] = [];
  if (can?.terminal)
    view.push({
      command: 'search',
      label: tr('app.tabMenu.searchTerminal'),
      shortcut: shortcutOf('terminal.search'),
    });
  if (typeof state.selection === 'boolean')
    view.push({
      command: 'askSelection',
      label: tr('app.tabMenu.selectionToChat'),
      disabled: !state.selection,
    });
  if (can?.log)
    view.push({
      command: 'log',
      label: state.recording
        ? tr('app.tabMenu.sessionRecordingRecording')
        : tr('app.tabMenu.sessionRecording'),
    });
  if (can?.guide) view.push({ command: 'guide', label: tr('app.tabMenu.showLockTerminalView') });
  if (can?.lineBreak)
    view.push({
      command: 'sendBreak',
      label: tr('app.tabMenu.sendBreak'),
      disabled: state.connection !== 'live',
    });
  if (can?.terminal && typeof state.highlight === 'boolean')
    view.push({
      command: 'highlight',
      label: state.highlight
        ? tr('app.tabMenu.turnOffHighlightsInThis')
        : tr('app.tabMenu.turnOnHighlightsInThis'),
    });
  if (state.server)
    view.push({
      command: 'server',
      label: tr('app.tabMenu.serverManagement'),
      shortcut: shortcutOf('tab.server'),
    });
  if (state.review !== null)
    view.push({
      command: 'review',
      label: tr('app.tabMenu.reviewChanges'),
      shortcut: shortcutOf('tab.review'),
      disabled: !state.review,
    });
  if (state.reload) view.push({ command: 'reload', label: tr('app.tabMenu.reloadFile') });
  if (state.history) view.push({ command: 'fileHistory', label: tr('git.fileHistory.menu') });
  if (state.chat)
    view.push(
      { command: 'newChat', label: tr('app.tabMenu.newChatAtSameLocation') },
      // The chat's own key while it has the focus, not an app shortcut: Ctrl+F is the shell's.
      { command: 'findChat', label: tr('app.tabMenu.findInConversation'), shortcut: modKey('F') },
      { command: 'copyChat', label: tr('app.tabMenu.copyConversation') },
    );
  if (typeof state.chatTerminal === 'boolean')
    view.push({
      command: 'chatTerminal',
      label: tr('app.tabMenu.openInTerminal'),
      disabled: !state.chatTerminal,
    });

  if (state.kube === 'open' || state.kube === 'close')
    view.push({
      command: 'kube',
      label:
        state.kube === 'open'
          ? tr('app.tabMenu.openKubernetesDashboard')
          : tr('app.tabMenu.closeKubernetesView'),
      disabled: state.connection !== 'live',
    });
  // Opening the same target again, in the folder the tab's shell is in now. The window-wide layout,
  // zoom and named workspaces live in the palette and shortcuts: they are not about this tab.
  const layout: TabMenuEntry[] = [];
  if (can?.split)
    layout.push(
      { command: 'newHere', label: tr('app.tabMenu.newTabInSameFolder') },
      {
        command: 'splitRight',
        label: tr('app.tabMenu.splitRightInSameFolder'),
        shortcut: shortcutOf('tab.splitRight'),
        disabled: state.narrow,
      },
    );
  if (can?.split && state.agents)
    layout.push(
      { command: 'claude', label: tr('app.tabMenu.claudeInSameFolder') },
      { command: 'codex', label: tr('app.tabMenu.codexInSameFolder') },
    );
  if (state.agentHooks)
    layout.push({ command: 'agentHooks', label: tr('app.tabMenu.agentStatusSetup') });
  if (can?.detach)
    layout.push({
      command: 'detach',
      label: tr('app.tabMenu.splitToNewWindow'),
      // The workspace does not move to another window yet (design §3.1).
      disabled: state.connection !== 'live' || state.kube === 'close' || state.kube === 'fixed',
    });
  if (typeof state.chatWindow === 'boolean')
    layout.push({
      command: 'chatWindow',
      label: tr('app.tabMenu.splitToNewWindow'),
      disabled: !state.chatWindow,
    });
  const life: TabMenuEntry[] = [];
  if (state.connection === 'live')
    life.push({ command: 'disconnect', label: tr('app.tabMenu.disconnect') });
  if (state.connection === 'ended') life.push({ command: 'reconnect', label: tr('ssh.reconnect') });
  life.push(
    { command: 'close', label: tr('ssh.closeTab') },
    {
      command: 'closeOthers',
      label: tr('app.tabMenu.closeOtherTabs'),
      disabled: state.otherTabs === 0,
    },
  );
  return [view, layout, life]
    .filter((section) => section.length)
    .flatMap((section, i) =>
      section.map((entry, j) => (i > 0 && j === 0 ? { ...entry, separated: true } : entry)),
    );
}

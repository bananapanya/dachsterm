import { tr } from '../lib/i18n';
import type { KubeMenu } from '../features/kube/kubeModel';
import type { SessionCapabilities } from '../features/terminal/sessionKind';
import { shortcutOf, titleOf } from './actionCatalog';
import type { Preset } from './workspaceLayout';

export type TabCommand =
  | 'search'
  | 'askSelection'
  | 'log'
  | 'guide'
  | 'highlight'
  | 'sendBreak'
  | 'server'
  | 'review'
  | 'splitRight'
  | 'splitDown'
  | 'zoom'
  | 'detach'
  | 'disconnect'
  | 'reconnect'
  | 'close'
  | 'closeOthers'
  | 'reload'
  | 'kube'
  | 'newChat'
  | 'copyChat'
  | 'saveWorkspace'
  | 'openWorkspace'
  | 'chatTerminal'
  | 'chatWindow'
  | Preset;
export type TabMenuState = {
  /** What the tab's session supports, or null for a game or the preview. */
  capabilities: SessionCapabilities | null;
  /** A terminal whose chat can take its selection: whether text is selected, or null for none. */
  selection?: boolean | null;
  /** What the menu can do with the Kubernetes workspace, when the session has one. */
  kube?: KubeMenu | null;
  /** A file tab, which can read its file again. */
  reload?: boolean;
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
  groupCount: number;
  zoomed: boolean;
  /** Other tabs in the same group. */
  otherTabs: number;
  /** All tabs in the window, which the arrange items lay out together. */
  tabCount: number;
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
  if (state.chat)
    view.push(
      { command: 'newChat', label: tr('app.tabMenu.newChatAtSameLocation') },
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
  const layout: TabMenuEntry[] = [];
  if (can?.split)
    layout.push(
      { command: 'splitRight', label: tr('app.tabMenu.splitRight'), disabled: state.narrow },
      { command: 'splitDown', label: tr('app.tabMenu.splitDown'), disabled: state.narrow },
    );
  layout.push({
    command: 'zoom',
    label: state.zoomed ? tr('app.tabMenu.restoreSplit') : tr('app.tabMenu.zoomIn'),
    shortcut: shortcutOf('view.zoom'),
    disabled: state.groupCount < 2,
  });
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
  // The whole window at once: for two tabs or more, or to gather one tab out of a split. Named
  // workspaces save or open the whole window too, and work with one tab or a narrow window.
  const arrange: TabMenuEntry[] = [
    ...((state.tabCount < 2 && state.groupCount < 2) || state.narrow
      ? []
      : ([
          { command: 'columns', label: titleOf('layout.columns') },
          { command: 'rows', label: titleOf('layout.rows') },
          { command: 'grid', label: titleOf('layout.grid') },
          { command: 'single', label: titleOf('layout.single'), disabled: state.groupCount < 2 },
        ] satisfies TabMenuEntry[])),
    { command: 'saveWorkspace', label: tr('app.tabMenu.saveAsWorkspace') },
    { command: 'openWorkspace', label: tr('app.tabMenu.openWorkspace') },
  ];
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
  return [view, layout, arrange, life]
    .filter((section) => section.length)
    .flatMap((section, i) =>
      section.map((entry, j) => (i > 0 && j === 0 ? { ...entry, separated: true } : entry)),
    );
}

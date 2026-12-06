import { games } from '../features/games/catalog';
import { capabilities } from '../features/terminal/sessionKind';
import { monitorTools, networkTools, toolActions } from '../features/tools/catalog';
import { tr, type MessageKey } from '../lib/i18n';
import { isMac, modKey } from '../lib/platform';
import { titled, type ActionEntry, type KeyBinding } from './actionEntry';
import type { AppShortcut } from './appShortcuts';
import { folderEntries, goToPathEntry, searchEntries } from './fileActions';
import { reviewable } from './useReviewTabs';
import { allTabs, type Preset, type Side } from './workspaceLayout';

export type { ActionContext, ActionEntry, ActionGroup, KeyBinding } from './actionEntry';

const pickTerminal = () => tr('app.actionCatalog.selectTerminalTab');
const tooNarrow = () => tr('app.actionCatalog.windowTooNarrow');
const notSplit = () => tr('app.actionCatalog.noSplitPanes');

/** Ctrl/Cmd+Alt with an arrow moves between panes; Ctrl+Alt+Shift stays with the terminal. */
const focusEntry = <N extends string>(name: N, side: Side, title: MessageKey, code: string) =>
  titled(title, {
    id: `view.focus${name}` as const,
    group: 'view',
    shortcut: { name: 'moveFocus', side },
    keys: { code, alt: true },
    run: (c) => c.workspace.moveFocus(side),
  });

// The other catalogs' titles are getters too; reading one here would keep the first language.
const toolTitle = (id: (typeof toolActions)[number]['id']) => () =>
  toolActions.find((tool) => tool.id === id)!.title;

const tabToolEntry = (tool: (typeof networkTools)[number] | (typeof monitorTools)[number]) =>
  titled(() => tool.title, {
    id: `tool.${tool.id}` as const,
    group: 'tools',
    run: (c) => c.tool(tool.id),
  });

const gameEntry = (game: (typeof games)[number]) =>
  titled(() => game.title, {
    id: `game.${game.id}` as const,
    group: 'game',
    run: (c) => c.game(game.id),
  });

/** The tab menu's arrange items: every tab in the window at once. */
const arrangeEntry = (preset: Preset, title: MessageKey) =>
  titled(title, {
    id: `layout.${preset}` as const,
    group: 'tab',
    blocked: (c) =>
      c.narrow
        ? tooNarrow()
        : preset === 'single' && c.workspace.groupCount < 2
          ? notSplit()
          : allTabs(c.workspace.layout.root).length < 2 && c.workspace.groupCount < 2
            ? tr('app.actionCatalog.needTwoTabs')
            : null,
    run: (c) => {
      c.workspace.preset(preset);
      c.arranged();
    },
  });

/** Every app action, declared once. Keys, the shortcut list and the buttons' hints come from here. */
export const actionCatalog = [
  titled('app.shortcutList.newConnection', {
    id: 'connection.new',
    group: 'connection',
    shortcut: { name: 'newConnection' },
    keys: { code: 'KeyN', shift: true },
    run: (c) => c.open.newConnection(),
  }),
  titled('app.shortcutList.localTerminal', {
    id: 'terminal.local',
    group: 'connection',
    shortcut: { name: 'local' },
    keys: { code: 'KeyL', shift: true },
    run: (c) => c.open.local(),
  }),
  titled('app.shortcutList.commandSnippetsDefaultCommands', {
    id: 'tool.commands',
    group: 'tools',
    shortcut: { name: 'commands' },
    keys: { code: 'KeyS', shift: true },
    run: (c) => c.open.commands(),
  }),
  titled('app.shortcutList.tunnels', {
    id: 'tool.tunnels',
    group: 'tools',
    shortcut: { name: 'tunnels' },
    keys: { code: 'KeyU', shift: true },
    run: (c) => c.open.tunnels(),
  }),
  titled('settings.title', {
    id: 'app.settings',
    group: 'settings',
    shortcut: { name: 'settings' },
    // Ctrl+, sends no control character, and Command+, opens settings in every Mac app.
    keys: { code: 'Comma' },
    run: (c) => c.open.settings(),
  }),
  titled('app.shortcutList.keyboardShortcuts', {
    id: 'app.help',
    group: 'settings',
    shortcut: { name: 'help' },
    // Ctrl+? as most apps write it. F1 stays with the terminal, where programs such as mc use it.
    keys: { code: 'Slash', shift: true },
    run: (c) => c.open.help(),
  }),
  titled('app.shortcutList.collapseExpandSidebar', {
    id: 'view.sidebar',
    group: 'view',
    shortcut: { name: 'sidebar' },
    keys: { code: 'KeyB', shift: true },
    run: (c) => c.sidebar.toggle(),
  }),
  titled('app.shortcutList.searchConnections', {
    id: 'connection.search',
    group: 'connection',
    shortcut: { name: 'sessionSearch' },
    keys: { code: 'KeyO', shift: true },
    run: (c) => c.sidebar.show('connections', true),
  }),
  titled('tree.files', {
    id: 'view.files',
    group: 'view',
    shortcut: { name: 'files' },
    keys: { code: 'KeyE', shift: true },
    run: (c) => c.sidebar.show('files'),
  }),
  titled('app.shortcutList.searchTerminal', {
    id: 'terminal.search',
    group: 'tab',
    shortcut: { name: 'terminalSearch' },
    keys: { code: 'KeyF', shift: true },
    blocked: (c) => (c.selected && capabilities(c.selected).terminal ? null : pickTerminal()),
    run: (c) => c.selected?.view.set({ search: true }),
  }),
  titled('app.shortcutList.fullScreenExit', {
    id: 'view.fullscreen',
    group: 'view',
    shortcut: { name: 'fullscreen' },
    keys: { code: 'F11', plain: true },
    run: (c) => c.fullscreen.toggle(),
  }),
  titled('app.shortcutList.expandSelectedTerminalRestoreSplit', {
    id: 'view.zoom',
    group: 'view',
    shortcut: { name: 'zoom' },
    keys: { code: 'Enter', shift: true },
    blocked: (c) => (c.workspace.groupCount > 1 ? null : notSplit()),
    run: (c) => c.workspace.toggleZoom(),
  }),
  focusEntry('Left', 'left', 'app.actionCatalog.focusLeft', 'ArrowLeft'),
  focusEntry('Right', 'right', 'app.actionCatalog.focusRight', 'ArrowRight'),
  focusEntry('Up', 'top', 'app.actionCatalog.focusUp', 'ArrowUp'),
  focusEntry('Down', 'bottom', 'app.actionCatalog.focusDown', 'ArrowDown'),
  titled('app.shortcutList.splitToTheRightOn', {
    id: 'tab.splitRight',
    group: 'tab',
    shortcut: { name: 'splitRight' },
    keys: { code: 'Backslash', shift: true },
    blocked: (c) =>
      !c.selected || !capabilities(c.selected).split
        ? tr('app.actionCatalog.selectSplittableTab')
        : c.narrow
          ? tooNarrow()
          : null,
    // Like the tab menu: the same target again in the same folder, as a new connection and shell.
    run: (c) =>
      c.selected && c.split(c.selected, { groupId: c.workspace.focusedGroup.id, side: 'right' }),
  }),
  titled('app.shortcutList.serverManagementSshTab', {
    id: 'tab.server',
    group: 'tab',
    shortcut: { name: 'server' },
    keys: { code: 'KeyJ', shift: true },
    blocked: (c) =>
      c.selected?.kind === 'ssh' && c.selected.snapshot().status === 'connected'
        ? null
        : tr('app.actionCatalog.selectConnectedSshTab'),
    run: (c) => c.selected && c.servers.open(c.selected),
  }),
  titled('app.shortcutList.reviewChangesShellTab', {
    id: 'tab.review',
    group: 'tab',
    shortcut: { name: 'review' },
    keys: { code: 'KeyG', shift: true },
    // The same test the review opens with, so the palette does not offer what then does nothing.
    blocked: (c) => {
      const can = reviewable(c.selected);
      if (can) return null;
      return can === false && c.selected?.snapshot().status === 'connected'
        ? tr('app.serverItems.noFolder')
        : tr('app.actionCatalog.selectConnectedSshTab');
    },
    run: (c) => c.selected && c.reviews.open(c.selected),
  }),
  titled('app.shortcutList.pauseInputSelectInputWindow', {
    id: 'terminal.inputScope',
    group: 'tab',
    shortcut: { name: 'inputScope' },
    keys: { code: 'KeyM', shift: true },
    run: (c) => c.input.shortcut(),
  }),
  titled('app.shortcutList.moveToNextInputWait', {
    id: 'chat.nextAgent',
    group: 'chat',
    shortcut: { name: 'nextAgent' },
    // Ctrl+> as "next". No control character or common program binding uses Ctrl+Shift+period.
    keys: { code: 'Period', shift: true },
    run: (c) => c.agents.next(),
  }),
  titled('app.shortcutList.agentChatNewChatLocation', {
    id: 'chat.open',
    group: 'chat',
    shortcut: { name: 'chat' },
    // A for agent. L, which editors use for chat, already opens a local terminal here.
    keys: { code: 'KeyA', shift: true },
    run: (c) => c.chats.toggleLauncher(),
  }),
  titled('app.actionCatalog.commandPalette', {
    id: 'app.palette',
    group: 'view',
    shortcut: { name: 'palette' },
    // P as in editors. xterm.js sends nothing for Ctrl+Shift+P, and the editor tabs use F1.
    keys: { code: 'KeyP', shift: true },
    run: (c) => c.open.palette(),
  }),
  // No keys below: the tools menu, the tab menu and the palette run these.
  titled('app.actionCatalog.viewActivity', {
    id: 'view.activity',
    group: 'view',
    run: (c) => c.open.activity(),
  }),
  titled('api.mock.toggle', {
    id: 'api.mock',
    group: 'tools',
    blocked: (c) => (c.api?.mockFocused ? null : tr('api.mock.choose')),
    run: (c) => c.api.toggleMock(),
  }),
  titled('api.findRequest', { id: 'api.find', group: 'tools', run: (c) => c.api.sidebar('find') }),
  titled('api.newDraft', {
    id: 'api.new',
    group: 'tools',
    shortcut: { name: 'newApi' },
    keys: { code: 'KeyN', alt: true },
    run: (c) => c.api.newRequest(),
  }),
  titled('api.exchange.import', {
    id: 'api.import',
    group: 'tools',
    run: (c) => c.api.sidebar('import'),
  }),
  titled('api.vars.environment', {
    id: 'api.environment',
    group: 'tools',
    blocked: (c) => (c.api?.requestFocused ? null : tr('api.selectRequest')),
    run: (c) => c.api.environment(),
  }),
  goToPathEntry,
  ...folderEntries,
  ...searchEntries,
  titled(toolTitle('sshKey'), { id: 'tool.sshKey', group: 'tools', run: (c) => c.open.sshKey() }),
  titled(toolTitle('editor'), { id: 'tool.editor', group: 'tools', run: (c) => c.open.editor() }),
  ...networkTools.map(tabToolEntry),
  ...monitorTools.map(tabToolEntry),
  arrangeEntry('columns', 'app.tabMenu.splitAllTabsHorizontally'),
  arrangeEntry('rows', 'app.tabMenu.splitAllTabsVertically'),
  arrangeEntry('grid', 'app.tabMenu.splitAllTabs2x2'),
  arrangeEntry('single', 'app.tabMenu.mergeAllTabs'),
  ...games.map(gameEntry),
] as const;

export type ActionId = (typeof actionCatalog)[number]['id'];
export const actionEntries: readonly ActionEntry[] = actionCatalog;
const entries = actionEntries;

export const sameShortcut = (a: AppShortcut, b: AppShortcut) =>
  a.name === b.name && (a.name !== 'moveFocus' || b.name !== 'moveFocus' || a.side === b.side);

export const actionFor = (shortcut: AppShortcut) =>
  entries.find((entry) => entry.shortcut && sameShortcut(entry.shortcut, shortcut));

type Keys = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

export const pressed = (keys: KeyBinding, e: Keys) =>
  e.code === keys.code &&
  (keys.plain ||
    ((e.ctrlKey || e.metaKey) && e.shiftKey === !!keys.shift && e.altKey === !!keys.alt));

const keyNames: Record<string, string> = {
  Comma: ',',
  Slash: '/',
  Period: '.',
  Backslash: '\\',
};

/** How this system writes a binding: Ctrl+Shift+N, or ⌘⇧N on a Mac. */
export function keyLabel(keys: KeyBinding) {
  if (keys.plain) return keys.code;
  const name = keyNames[keys.code] ?? keys.code.replace(/^Key/, '');
  return modKey(`${keys.alt ? 'Alt+' : ''}${keys.shift ? 'Shift+' : ''}${name}`);
}

/** The words of one action, where a menu lists it beside other things. */
export const titleOf = (id: ActionId) => entries.find((entry) => entry.id === id)!.title;

/** The key of one action, for the hint beside a button or a menu item. */
export function shortcutOf(id: ActionId) {
  const keys = entries.find((entry) => entry.id === id)?.keys;
  return keys ? keyLabel(keys) : '';
}

/** One line of the shortcut list: an action, or a key the focused content handles itself. */
export type ShortcutRow = { title: string; keys: string; actions: readonly ActionId[] };

const focusIds = ['view.focusLeft', 'view.focusRight', 'view.focusUp', 'view.focusDown'] as const;
const owned = (title: MessageKey, keys: string): ShortcutRow => ({
  title: tr(title),
  keys,
  actions: [],
});
const menuKeys = () => tr('app.shortcutList.shiftF10MenuKeyRight');
const row = (id: ActionId): ShortcutRow => ({
  title: titleOf(id),
  keys: shortcutOf(id),
  actions: [id],
});

/** The keyboard shortcut list, in the order it is read. */
export function shortcutRows(): ShortcutRow[] {
  return [
    ...(
      [
        'connection.new',
        'api.new',
        'terminal.local',
        'tool.commands',
        'tool.tunnels',
        'app.settings',
        'app.help',
        'app.palette',
        'view.sidebar',
        'connection.search',
        'view.files',
        'terminal.search',
      ] as const
    ).map(row),
    owned('app.shortcutList.saveFileSaveAsAnother', `${modKey('S')} / ${modKey('Shift+S')}`),
    ...(['view.fullscreen', 'view.zoom'] as const).map(row),
    {
      title: tr('app.shortcutList.moveFocusBetweenTabs'),
      keys: tr('app.shortcutList.arrowKey', { value1: modKey('Alt') }),
      actions: focusIds,
    },
    ...(
      [
        'tab.splitRight',
        'tab.server',
        'tab.review',
        'terminal.inputScope',
        'chat.nextAgent',
        'chat.open',
      ] as const
    ).map(row),
    owned('app.shortcutList.tabNavigationTabFocus', '← / → · Home / End'),
    owned('app.shortcutList.tabMenuArrangeAllTabs', menuKeys()),
    owned('app.shortcutList.rowMenuInNetworkTools', menuKeys()),
    owned('app.shortcutList.terminalCopyPaste', `${modKey('Shift+C')} / V · Shift+Insert`),
    owned(
      'app.shortcutList.terminalFontSize',
      tr('app.shortcutList.scroll', { value1: isMac ? '⌘' : 'Ctrl' }),
    ),
    owned('app.shortcutList.moveToPreviousNextPrompt', `${modKey('Shift+↑')} / ↓`),
    owned('app.shortcutList.selectPasteInTuiMouse', tr('app.shortcutList.shiftDragRightClick')),
    owned('app.shortcutList.closeMenuDialog', 'Esc'),
    ...(isMac ? [owned('app.shortcutList.closeTabCloseWindowIf', '⌘W')] : []),
  ];
}

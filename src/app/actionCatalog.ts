import { games } from '../features/games/catalog';
import { capabilities } from '../features/terminal/sessionKind';
import { monitorTools, networkTools, toolActions } from '../features/tools/catalog';
import { tr } from '../lib/i18n';
import { modKey } from '../lib/platform';
import { titled, type ActionEntry, type KeyBinding } from './actionEntry';
import type { AppShortcut } from './appShortcuts';
import { folderEntries, goToPathEntry, searchEntries } from './fileActions';
import { reviewable } from './useReviewTabs';
import { tooNarrow, viewEntries } from './viewActions';

export type { ActionContext, ActionEntry, ActionGroup, KeyBinding } from './actionEntry';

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

/**
 * Every app action, declared once under the heading that lists it. Keys, the shortcut list and the
 * buttons' hints come from here. An entry without keys is run from a menu, the start page or the
 * palette.
 */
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
  titled('app.shortcutList.searchConnections', {
    id: 'connection.search',
    group: 'connection',
    shortcut: { name: 'sessionSearch' },
    keys: { code: 'KeyO', shift: true },
    run: (c) => c.sidebar.show('connections', true),
  }),
  titled('app.shortcutList.searchTerminal', {
    id: 'terminal.search',
    group: 'terminal',
    shortcut: { name: 'terminalSearch' },
    keys: { code: 'KeyF', shift: true },
    blocked: (c) =>
      c.selected && capabilities(c.selected).terminal
        ? null
        : tr('app.actionCatalog.selectTerminalTab'),
    run: (c) => c.selected?.view.set({ search: true }),
  }),
  titled('app.shortcutList.splitToTheRightOn', {
    id: 'tab.splitRight',
    group: 'terminal',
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
  titled('app.shortcutList.pauseInputSelectInputWindow', {
    id: 'terminal.inputScope',
    group: 'terminal',
    shortcut: { name: 'inputScope' },
    keys: { code: 'KeyM', shift: true },
    run: (c) => c.input.shortcut(),
  }),
  goToPathEntry,
  ...folderEntries,
  ...searchEntries,
  titled(toolTitle('editor'), { id: 'tool.editor', group: 'files', run: (c) => c.open.editor() }),
  ...viewEntries,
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
  titled('app.shortcutList.serverManagementSshTab', {
    id: 'tab.server',
    group: 'tools',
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
    group: 'tools',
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
  ...monitorTools.map(tabToolEntry),
  ...networkTools.map(tabToolEntry),
  titled(toolTitle('sshKey'), { id: 'tool.sshKey', group: 'tools', run: (c) => c.open.sshKey() }),
  titled('api.newDraft', {
    id: 'api.new',
    group: 'api',
    shortcut: { name: 'newApi' },
    keys: { code: 'KeyN', alt: true },
    run: (c) => c.api.newRequest(),
  }),
  titled('api.findRequest', { id: 'api.find', group: 'api', run: (c) => c.api.sidebar('find') }),
  titled('app.actionCatalog.importApi', {
    id: 'api.import',
    group: 'api',
    run: (c) => c.api.sidebar('import'),
  }),
  titled('app.actionCatalog.apiEnvironment', {
    id: 'api.environment',
    group: 'api',
    blocked: (c) => (c.api?.requestFocused ? null : tr('api.selectRequest')),
    run: (c) => c.api.environment(),
  }),
  titled('api.mock.toggle', {
    id: 'api.mock',
    group: 'api',
    blocked: (c) => (c.api?.mockFocused ? null : tr('api.mock.choose')),
    run: (c) => c.api.toggleMock(),
  }),
  titled('app.shortcutList.agentChatNewChatLocation', {
    id: 'chat.open',
    group: 'chat',
    shortcut: { name: 'chat' },
    // A for agent. L, which editors use for chat, already opens a local terminal here.
    keys: { code: 'KeyA', shift: true },
    run: (c) => c.chats.toggleLauncher(),
  }),
  titled('chat.chatOpenDialog.newChatInAFolder', {
    id: 'chat.choose',
    group: 'chat',
    run: (c) => c.chats.choose(),
  }),
  titled('app.shortcutList.moveToNextInputWait', {
    id: 'chat.nextAgent',
    group: 'chat',
    shortcut: { name: 'nextAgent' },
    // Ctrl+> as "next". No control character or common program binding uses Ctrl+Shift+period.
    keys: { code: 'Period', shift: true },
    run: (c) => c.agents.next(),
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
  ...games.map(gameEntry),
] as const;

export type ActionId = (typeof actionCatalog)[number]['id'];
export const actionEntries: readonly ActionEntry[] = actionCatalog;
const entries = actionEntries;

export const sameShortcut = (a: AppShortcut, b: AppShortcut) =>
  a.name === b.name && (a.name !== 'moveFocus' || b.name !== 'moveFocus' || a.side === b.side);

export const actionFor = (shortcut: AppShortcut) =>
  entries.find((entry) => entry.shortcut && sameShortcut(entry.shortcut, shortcut));

type Keys = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'> &
  Partial<Pick<KeyboardEvent, 'getModifierState'>>;

// Windows reports AltGr as Ctrl+Alt: AltGr+N types a letter on some layouts, never a shortcut.
export const pressed = (keys: KeyBinding, e: Keys) =>
  e.code === keys.code &&
  (keys.plain ||
    (!e.getModifierState?.('AltGraph') &&
      (e.ctrlKey || e.metaKey) &&
      e.shiftKey === !!keys.shift &&
      e.altKey === !!keys.alt));

const keyNames: Record<string, string> = {
  Comma: ',',
  Slash: '/',
  Period: '.',
  Backslash: '\\',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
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

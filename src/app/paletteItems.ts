import { games } from '../features/games/catalog';
import type { TerminalSession } from '../features/terminal/session';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import type { Snippet } from '../features/terminal/snippets';
import { tr } from '../lib/i18n';
import type { Profile } from '../lib/ipc';
import { requestSettings } from '../lib/settingsRequest';
import { actionEntries, keyLabel, type ActionContext } from './actionCatalog';
import type { PaletteItem } from './paletteSearch';
import type { RecentChat } from './RecentChats';
import { serverItems, type ServerLinks } from './serverItems';
import type { ServerScope } from './serverScope';
import { settingsSections } from './SettingsDialog';
import type { TabCommand, TabMenuEntry } from './tabMenu';
import { focusActiveTerminal, focusSelectedTab } from './WorkspaceGrid';
import { allTabs, tabKey, type TabRef } from './workspaceLayout';

/** What the palette finds beyond the fixed actions, read each time it opens and never polled. */
export type PaletteSources = {
  profiles: Profile[];
  /** The same path as the connection tree's Connect, password prompt included. */
  connect(profile: Profile): void;
  locals: LocalTarget[];
  openLocal(target: LocalTarget): void;
  /** Terminal tabs, whose header is their session's name. */
  sessions: TerminalSession[];
  /** The header of any other tab that a tab hook owns. */
  tabTitle(key: string): string | undefined;
  chats: readonly Pick<RecentChat, 'key' | 'title' | 'detail' | 'go'>[];
  /** Opens the command window on a snippet; the palette itself sends nothing to a terminal. */
  openSnippet(id: string): void;
  /** What the focused tab's own menu offers. */
  currentTab?: () => readonly CurrentTabItem[];
  /** The focused tab's server, whose actions head the list. */
  server?: ServerScope | null;
  /** Named workspaces: saving, the list window and each saved one (IX.9). */
  workspaces?: PaletteItem[];
};

export type CurrentTabItem = Pick<TabMenuEntry, 'command' | 'label' | 'disabled'> & {
  run(): void;
};
/** The tab menu's items the catalog already has, with their keys and why they cannot run. */
const inCatalog: ReadonlySet<TabCommand> = new Set(['search', 'server', 'review', 'splitRight']);

const address = (p: Profile) => `${p.username ? `${p.username}@` : ''}${p.host}`;

function titleOfTab(tab: TabRef, sources: PaletteSources) {
  if (tab.kind === 'session')
    return sources.sessions.find((s) => s.tabId === tab.tabId)?.profile.name;
  if (tab.kind === 'game') return games.find((game) => game.id === tab.id)?.title;
  if (tab.kind === 'preview') return tr('app.terminalPreviewCell.terminalPreview');
  return sources.tabTitle(tabKey(tab));
}

/** Everything the palette can run right now, in the order an empty search lists it. */
export function paletteItems(
  context: ActionContext,
  sources: PaletteSources,
  snippets: readonly Snippet[],
  links?: ServerLinks,
): PaletteItem[] {
  // First in the list, so a server item wins a tie with the same words elsewhere.
  const server = sources.server && links ? serverItems(sources.server, links) : [];
  const tabs = allTabs(context.workspace.layout.root).flatMap((tab): PaletteItem[] => {
    const title = titleOfTab(tab, sources);
    if (!title) return [];
    return [
      {
        id: `tab:${tabKey(tab)}`,
        title,
        group: 'openTabs',
        scope: 'tabs',
        run: () => {
          context.workspace.open(tab);
          if (tab.kind === 'session') focusActiveTerminal();
          else focusSelectedTab();
        },
      },
    ];
  });
  const connections = sources.profiles.map((profile): PaletteItem => ({
    id: `profile:${profile.id}`,
    title: profile.name,
    group: 'connection',
    scope: 'connections',
    detail: address(profile),
    run: () => sources.connect(profile),
  }));
  const locals = sources.locals.map((target): PaletteItem => ({
    id: `local:${target.id}`,
    title: target.name,
    group: 'connection',
    scope: 'connections',
    detail: tr(target.kind === 'wsl' ? 'app.app.wslDistribution' : 'app.app.localShell'),
    run: () => sources.openLocal(target),
  }));
  const actions = actionEntries
    .filter((entry) => entry.id !== 'app.palette')
    .map((entry): PaletteItem => ({
      id: `action:${entry.id}`,
      title: entry.title,
      words: entry.words,
      group: entry.group,
      keys: entry.keys && keyLabel(entry.keys),
      blocked: entry.blocked?.(context) ?? null,
      run: () => entry.run(context),
    }));
  const focusedKey = context.workspace.focusedGroup.active;
  const focused = allTabs(context.workspace.layout.root).find((tab) => tabKey(tab) === focusedKey);
  const name = (focused && titleOfTab(focused, sources)) ?? '';
  const currentTab = (focused ? (sources.currentTab?.() ?? []) : [])
    // The menu greys an item out without a reason, and the palette lists nothing without one.
    .filter((entry) => !entry.disabled && !inCatalog.has(entry.command))
    .map((entry): PaletteItem => ({
      id: `currentTab:${entry.command}`,
      title: entry.label,
      group: 'currentTab',
      heading: tr('app.paletteItems.currentTab', { name }),
      run: entry.run,
    }));
  const chats = sources.chats.map((chat): PaletteItem => ({
    id: `chat:${chat.key}`,
    title: chat.title,
    group: 'chat',
    scope: 'tabs',
    detail: chat.detail,
    run: chat.go,
  }));
  const snippetItems = snippets.map((snippet): PaletteItem => ({
    id: `snippet:${snippet.id}`,
    title: snippet.name,
    group: 'snippets',
    detail: snippet.group || undefined,
    run: () => sources.openSnippet(snippet.id),
  }));
  const settings = settingsSections.map(({ id, label }): PaletteItem => ({
    id: `settings:${id}`,
    title: tr('app.paletteItems.settingsSection', { section: label }),
    group: 'settings',
    run: () => requestSettings({ section: id }),
  }));
  return [
    ...server,
    ...tabs,
    ...connections,
    ...locals,
    ...(sources.workspaces ?? []),
    ...currentTab,
    ...actions,
    ...chats,
    ...snippetItems,
    ...settings,
  ];
}

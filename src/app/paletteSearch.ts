import { hangulIndex } from '../lib/hangulMatch';
import { tr, type MessageKey } from '../lib/i18n';
import { saveSetting } from '../lib/saveSetting';

/** The palette's headings, in the order an empty search shows them. Every `ActionGroup` is one. */
export const paletteGroups = [
  'server',
  'openTabs',
  'connection',
  'workspace',
  'workspaceFolder',
  'currentTab',
  'terminal',
  'files',
  'view',
  'tools',
  'api',
  'chat',
  'snippets',
  'settings',
  'game',
] as const;
export type PaletteGroup = (typeof paletteGroups)[number];

const groupLabels: Record<PaletteGroup | 'recent', MessageKey> = {
  server: 'app.paletteSearch.server',
  openTabs: 'app.paletteSearch.openTabs',
  connection: 'tree.connections',
  workspace: 'app.paletteSearch.workspace',
  workspaceFolder: 'app.paletteSearch.workspaceFolder',
  currentTab: 'app.paletteSearch.currentTab',
  terminal: 'app.paletteSearch.terminal',
  files: 'tree.files',
  view: 'app.paletteSearch.view',
  tools: 'app.headerTools.tools',
  api: 'app.paletteSearch.api',
  chat: 'app.paletteSearch.chat',
  snippets: 'app.paletteSearch.snippets',
  settings: 'settings.title',
  game: 'app.headerTools.games',
  recent: 'tree.recent',
};
/** A heading's words in the display language. The search reads them too. */
export const paletteGroupLabel = (group: PaletteGroup | 'recent') => tr(groupLabels[group]);

export type PaletteItem = {
  /** Stable across openings, so the recent list can name it: `action:…`, `profile:…`, … */
  id: string;
  title: string;
  group: PaletteGroup;
  /** The words over the item's group when they say more than its name, such as which server. */
  heading?: string;
  /** A second line of words that the search also reads, such as a server's address. */
  detail?: string;
  /** Other words the search reads and the list does not show: the title in the other language. */
  words?: string;
  /** The scope that lists the item. Without one it is a command. */
  scope?: 'connections' | 'tabs';
  keys?: string;
  /** Why the item does nothing right now, or null. */
  blocked?: string | null;
  run(): void;
};

export type PaletteSection = {
  group: PaletteGroup | 'recent';
  /** The group's words. */
  title: string;
  /** The heading shown, when the items name one. */
  label?: string;
  items: PaletteItem[];
};

const sectionOf = (group: PaletteGroup, items: PaletteItem[]): PaletteSection => ({
  group,
  title: paletteGroupLabel(group),
  label: items[0].heading,
  items,
});

/**
 * What can be looked through: everything, or one kind of thing named by the query's first letter.
 * File names and contents are only handed to the search tab; nothing is read while typing.
 */
export const paletteScopes = [
  { id: 'all', prefix: '', label: 'app.paletteSearch.scopeAll' },
  { id: 'commands', prefix: '>', label: 'app.paletteSearch.scopeCommands' },
  { id: 'connections', prefix: '@', label: 'tree.connections' },
  { id: 'tabs', prefix: '#', label: 'app.paletteSearch.openTabs' },
  { id: 'name', prefix: '/', label: 'app.paletteSearch.scopeNames' },
  { id: 'content', prefix: '%', label: 'app.paletteSearch.scopeContent' },
] as const satisfies readonly { id: string; prefix: string; label: MessageKey }[];
export type PaletteScope = (typeof paletteScopes)[number]['id'];

/** The scope a query names, and the words after it. */
export function readQuery(query: string): { scope: PaletteScope; text: string } {
  const typed = query.trimStart();
  const named = paletteScopes.find(({ prefix }) => prefix && typed.startsWith(prefix));
  return named
    ? { scope: named.id, text: typed.slice(named.prefix.length).trim() }
    : { scope: 'all', text: query.trim() };
}

export const inScope = (item: PaletteItem, scope: PaletteScope) =>
  scope === 'all' || (item.scope ?? 'commands') === scope;

const recentShown = 5;
/** Headings whose items depend on the focused tab, so they are never listed as recent. */
const ownHeading = new Set<PaletteGroup>(['server', 'currentTab']);

const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase();

/**
 * How well an item matches every word of the query, or -1 when one word is missing. Words in the
 * title count more than words found only in the detail or the heading, and a title that starts
 * with the first word counts most.
 */
export function matchScore(item: PaletteItem, words: string[]) {
  const title = fold(item.title);
  const heading = item.heading ?? paletteGroupLabel(item.group);
  const rest = fold(`${item.detail ?? ''} ${item.words ?? ''} ${heading}`);
  let score = 0;
  for (const word of words) {
    if (title.includes(word)) score += 2;
    else if (rest.includes(word) || hangulIndex(title, word) >= 0) score += 1;
    else return -1;
  }
  if (words.length && hangulIndex(title, words[0]) === 0) score += 1;
  return score;
}

export const queryWords = (query: string) => fold(query).split(/\s+/).filter(Boolean);

/**
 * The items a query finds, under their headings. With no query the focused tab's server comes
 * first, then the recent picks and every other heading in its usual order; a server item stays in
 * its own heading so that heading always reads the same. With a query, the best match leads, a
 * recent pick wins a tie, and each heading sits where its best item is.
 */
export function searchPalette(
  items: readonly PaletteItem[],
  query: string,
  recent: readonly string[],
  /** With no query, also what cannot run now and why: for a list of one kind of thing. */
  showBlocked = false,
): PaletteSection[] {
  const words = queryWords(query);
  const recency = (item: PaletteItem) => {
    const at = recent.indexOf(item.id);
    return at < 0 ? recent.length : at;
  };
  if (!words.length) {
    const latest = items
      .filter((item) => !ownHeading.has(item.group) && recent.includes(item.id))
      .sort((a, b) => recency(a) - recency(b))
      .slice(0, recentShown);
    const sections: PaletteSection[] = [];
    for (const group of paletteGroups) {
      const listed = items.filter(
        (item) =>
          item.group === group &&
          !latest.includes(item) &&
          // A list nobody asked a question of holds only what can be done now.
          (!item.blocked || showBlocked || group === 'server'),
      );
      if (listed.length) sections.push(sectionOf(group, listed));
      if (group === 'server' && latest.length)
        sections.push({ group: 'recent', title: paletteGroupLabel('recent'), items: latest });
    }
    return sections;
  }
  const found = items
    .map((item, order) => ({ item, order, score: matchScore(item, words) }))
    .filter((hit) => hit.score >= 0)
    .sort((a, b) => b.score - a.score || recency(a.item) - recency(b.item) || a.order - b.order);
  const sections: PaletteSection[] = [];
  for (const { item } of found) {
    const section = sections.find((s) => s.group === item.group);
    if (section) section.items.push(item);
    else sections.push(sectionOf(item.group, [item]));
  }
  return sections;
}

const recentKey = 'dachsterm.palette.recent';
const recentLimit = 20;

/** The ids of the latest picks, newest first. Anything else in storage is ignored. */
export function readRecent(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(recentKey) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved
      .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 300)
      .slice(0, recentLimit);
  } catch {
    // Blocked storage or a damaged value: the palette starts without recent picks.
    return [];
  }
}

/** Puts a pick first in the recent list and saves it. */
export function rememberRecent(id: string, recent: readonly string[]) {
  const next = [id, ...recent.filter((other) => other !== id)].slice(0, recentLimit);
  saveSetting(recentKey, JSON.stringify(next));
  return next;
}

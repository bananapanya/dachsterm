import { tr, type MessageKey } from '../lib/i18n';

/** The palette's headings, in the order an empty search shows them. Every `ActionGroup` is one. */
export const paletteGroups = [
  'server',
  'openTabs',
  'connection',
  'workspace',
  'workspaceFolder',
  'tab',
  'view',
  'tools',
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
  tab: 'app.paletteSearch.tabs',
  view: 'app.paletteSearch.view',
  tools: 'app.headerTools.tools',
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

const recentShown = 5;

const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase();

/**
 * How well an item matches every word of the query, or -1 when one word is missing. Words in the
 * title count more than words found only in the detail or the heading, and a title that starts
 * with the first word counts most.
 */
export function matchScore(item: PaletteItem, words: string[]) {
  const title = fold(item.title);
  const rest = fold(`${item.detail ?? ''} ${item.heading ?? paletteGroupLabel(item.group)}`);
  let score = 0;
  for (const word of words) {
    if (title.includes(word)) score += 2;
    else if (rest.includes(word)) score += 1;
    else return -1;
  }
  if (words.length && title.startsWith(words[0])) score += 1;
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
): PaletteSection[] {
  const words = queryWords(query);
  const recency = (item: PaletteItem) => {
    const at = recent.indexOf(item.id);
    return at < 0 ? recent.length : at;
  };
  if (!words.length) {
    const latest = items
      .filter((item) => item.group !== 'server' && recent.includes(item.id))
      .sort((a, b) => recency(a) - recency(b))
      .slice(0, recentShown);
    const sections: PaletteSection[] = [];
    for (const group of paletteGroups) {
      const listed = items.filter((item) => item.group === group && !latest.includes(item));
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
  try {
    localStorage.setItem(recentKey, JSON.stringify(next));
  } catch {
    // Only the ordering of the next opening is lost.
  }
  return next;
}

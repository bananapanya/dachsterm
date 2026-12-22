import type { ChatItem } from './chatTypes';

/** Case and the way a Mac writes Korean file names apart make no difference to finding. */
export const foldText = (text: string) => text.normalize('NFC').toLowerCase();

/** The words of an entry that finding looks through, including a tool's folded output. */
function wordsOf(item: ChatItem): string {
  switch (item.kind) {
    case 'user':
      return [item.text, ...item.files].join('\n');
    case 'agent':
    case 'notice':
      return item.text;
    case 'tool':
      return [item.name, item.summary, item.edit?.path ?? '', item.output].join('\n');
    case 'approval':
      return [item.tool, item.summary, item.detail, item.answer].join('\n');
    case 'thinking':
      return '';
  }
}

// An entry is a new object whenever it changes, so its folded words are worked out once.
const folded = new WeakMap<ChatItem, string>();
function foldedWords(item: ChatItem) {
  let words = folded.get(item);
  if (words === undefined) {
    words = foldText(wordsOf(item));
    folded.set(item, words);
  }
  return words;
}

/** The entries that have `query` in them, oldest first, by their ID. */
export function findItems(items: readonly ChatItem[], query: string): number[] {
  const wanted = foldText(query.trim());
  if (!wanted) return [];
  return items.filter((item) => foldedWords(item).includes(wanted)).map((item) => item.id);
}

/**
 * The match to show after a step from `current`: the next one down, or the one before with
 * `back`, going round at either end. A match that is gone gives way to the newest.
 */
export function stepMatch(matches: readonly number[], current: number | null, back: boolean) {
  if (!matches.length) return null;
  const at = current === null ? -1 : matches.indexOf(current);
  if (at < 0) return matches[matches.length - 1];
  return matches[(at + (back ? matches.length - 1 : 1)) % matches.length];
}

/** The match shown: the one chosen while it still matches, else the newest. */
export const shownMatch = (matches: readonly number[], current: number | null) =>
  current !== null && matches.includes(current) ? current : (matches.at(-1) ?? null);

import type { ChatItem } from './chatTypes';

/** How many sent messages the prompt box goes back through. */
const kept = 100;

/** What was sent in this chat, oldest first. A message sent twice in a row is there once. */
export function sentTexts(items: readonly ChatItem[]): string[] {
  const texts: string[] = [];
  for (const item of items)
    if (item.kind === 'user' && item.text.trim() && texts.at(-1) !== item.text)
      texts.push(item.text);
  return texts.slice(-kept);
}

/** Going back through sent messages: `at` is the one shown, `kept` what was typed before. */
export type Recall = { at: number; kept: string };

/**
 * The prompt box after an arrow key, or null when the key is the box's own. Up goes back only from
 * an empty box or a message already recalled, and only from its first line; Down comes forward from
 * the last line, and past the newest message gives back what was typed.
 */
export function recallStep(
  sent: readonly string[],
  recall: Recall | null,
  box: { text: string; from: number; to: number },
  up: boolean,
): { text: string; recall: Recall | null } | null {
  if (up) {
    if ((!recall && box.text) || box.text.slice(0, box.from).includes('\n')) return null;
    const at = recall ? recall.at - 1 : sent.length - 1;
    if (at < 0) return null;
    return { text: sent[at], recall: { at, kept: recall ? recall.kept : box.text } };
  }
  if (!recall || box.text.slice(box.to).includes('\n')) return null;
  const at = recall.at + 1;
  if (at >= sent.length) return { text: recall.kept, recall: null };
  return { text: sent[at], recall: { at, kept: recall.kept } };
}

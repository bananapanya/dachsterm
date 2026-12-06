export type TreeKeyboardEvent = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'
>;

/** What a key does to the rows of a file list, where a row has the focus. */
export type TreeKey =
  | { kind: 'move'; to: 'next' | 'previous' | 'first' | 'last' }
  /** Opens a closed folder, or goes to the first row inside an open one. */
  | { kind: 'right' }
  /** Closes an open folder, or goes to the row of the folder holding this one. */
  | { kind: 'left' }
  /** A letter of a name to go to. */
  | { kind: 'type'; text: string };

const moves: Record<string, Extract<TreeKey, { kind: 'move' }>['to']> = {
  ArrowDown: 'next',
  ArrowUp: 'previous',
  Home: 'first',
  End: 'last',
};

/**
 * The tree's own keys. Enter and Space stay with the row, a button: they open what a double click
 * and a click open. Space is a letter only while a name is being typed. Keys with Ctrl, Command or
 * Option belong to the panel and the app.
 */
export function treeKey(event: TreeKeyboardEvent, typing: boolean): TreeKey | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const to = moves[event.key];
  if (to) return event.shiftKey ? null : { kind: 'move', to };
  if (event.key === 'ArrowRight' && !event.shiftKey) return { kind: 'right' };
  if (event.key === 'ArrowLeft' && !event.shiftKey) return { kind: 'left' };
  // One character: `key` names other keys with whole words (`Tab`, `F2`).
  if ([...event.key].length !== 1 || (event.key === ' ' && !typing)) return null;
  return { kind: 'type', text: event.key };
}

/**
 * A name and typed letters as one form. Compatibility decomposition makes a macOS NFD name equal
 * its NFC spelling, and turns a typed Hangul letter such as ㅎ into the lead of 한.
 */
const fold = (text: string) => text.normalize('NFKD').toLocaleLowerCase();

/**
 * The row whose name starts with what was typed, searched from the focused row onward and around.
 * The same letter again goes on to the next such name; more letters narrow the name from here.
 */
export function typeAhead(labels: readonly string[], current: number, typed: string): number {
  const letters = [...typed];
  const repeated = letters.every((letter) => letter === letters[0]);
  const wanted = fold(repeated ? letters[0] : typed);
  const start = repeated ? current + 1 : current;
  for (let i = 0; i < labels.length; i++) {
    const at = (((start + i) % labels.length) + labels.length) % labels.length;
    if (fold(labels[at]).startsWith(wanted)) return at;
  }
  return -1;
}

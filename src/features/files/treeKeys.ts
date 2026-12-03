type Keys = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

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
export function treeKey(event: Keys, typing: boolean): TreeKey | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const to = moves[event.key];
  if (to) return event.shiftKey ? null : { kind: 'move', to };
  if (event.key === 'ArrowRight' && !event.shiftKey) return { kind: 'right' };
  if (event.key === 'ArrowLeft' && !event.shiftKey) return { kind: 'left' };
  // One character: `key` names other keys with whole words (`Tab`, `F2`).
  if ([...event.key].length !== 1 || (event.key === ' ' && !typing)) return null;
  return { kind: 'type', text: event.key };
}

/** Where the panel goes: the folder above, or one step through the folders it has shown. */
export type PanelKey = 'up' | 'back' | 'forward';

/**
 * Option or Alt with an arrow moves between folders. A Mac also takes Command+Up and Finder's
 * Command+[ and Command+], which mouse software often sends for the side buttons.
 */
export function panelKey(event: Keys, mac: boolean): PanelKey | null {
  if (event.shiftKey || event.ctrlKey) return null;
  if (event.altKey && !event.metaKey) {
    if (event.key === 'ArrowUp') return 'up';
    if (event.key === 'ArrowLeft') return 'back';
    if (event.key === 'ArrowRight') return 'forward';
    return null;
  }
  if (!mac || !event.metaKey || event.altKey) return null;
  if (event.key === 'ArrowUp') return 'up';
  if (event.key === '[') return 'back';
  if (event.key === ']') return 'forward';
  return null;
}

/** The mouse's back (3) and forward (4) side buttons. */
export const mouseStep = (button: number): -1 | 1 | null =>
  button === 3 ? -1 : button === 4 ? 1 : null;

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

/** A row's folder row in the tree: names are paths below the listed folder, joined with `/`. */
export function parentRow(name: string): string | null {
  const slash = name.lastIndexOf('/');
  return slash > 0 ? name.slice(0, slash) : null;
}

/** The last name of a path, the row to stand on after going up from it. */
export function lastName(path: string): string | undefined {
  return path
    .split(/[\\/]+/)
    .filter(Boolean)
    .pop();
}

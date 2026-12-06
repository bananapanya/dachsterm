import type { TreeKeyboardEvent } from '../../lib/treeNavigation';
export { treeKey, typeAhead } from '../../lib/treeNavigation';

/** Where the panel goes: the folder above, or one step through the folders it has shown. */
export type PanelKey = 'up' | 'back' | 'forward';

/**
 * Option or Alt with an arrow moves between folders. A Mac also takes Command+Up and Finder's
 * Command+[ and Command+], which mouse software often sends for the side buttons.
 */
export function panelKey(event: TreeKeyboardEvent, mac: boolean): PanelKey | null {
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

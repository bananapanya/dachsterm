import {
  createContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import { isMac } from '../../lib/platform';
import { childPath, type ClickKeys, type FileEntry, type TreeRow } from './fileList';
import { noHistory, rowTowards, stepped, visited } from './folderHistory';
import { lastName, mouseStep, panelKey, parentRow, treeKey, typeAhead } from './treeKeys';

type Row = TreeRow<FileEntry> & { path: string };

/** What the keys of a file list need from its tree and from the panel that owns it. */
export type TreeNav = {
  /** The listed folder. */
  path: string;
  rows: readonly Row[];
  selection: readonly string[];
  /** Selects a row as a click with these keys does. */
  choose(row: Row, keys: ClickKeys): void;
  toggle(name: string): void;
  /** Lists a folder, with the named row selected. */
  go(path: string, select?: string): unknown;
};

/**
 * The one row of a list in the tab order. Undefined outside a list, where rows keep the browser's
 * own order.
 */
export const TabStopContext = createContext<string | null | undefined>(undefined);

const plain: ClickKeys = { ctrlKey: false, metaKey: false, shiftKey: false };
/** Letters typed closer together than this make one name. */
const typingPause = 1000;
const editable = 'input, textarea, select, [contenteditable="true"], dialog';

/**
 * Moves through a file list with the keyboard: one row is in the tab order and the arrows move it.
 * The panel around the list goes up, back and forward with Alt and the arrows and the mouse's side
 * buttons, except in a text field, where those keys move the caret. The history is the panel's
 * own and ends with it.
 */
export function useTreeKeys(tree: TreeNav) {
  const list = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<{ path: string; name: string } | null>(null);
  const typed = useRef({ text: '', at: -Infinity });
  const history = useRef(noHistory);
  /** The list had the focus, so a new listing takes it over when the focused row goes away. */
  const inside = useRef(false);
  const names = tree.rows.map((row) => row.name);
  const stop =
    focus?.path === tree.path && names.includes(focus.name)
      ? focus.name
      : (tree.selection.find((name) => names.includes(name)) ?? names[0] ?? null);

  const button = (name: string) =>
    [...(list.current?.querySelectorAll<HTMLElement>('.file-row') ?? [])].find(
      (row) => row.dataset.fileName === name,
    );
  function moveTo(row: Row | undefined) {
    if (!row) return;
    tree.choose(row, plain);
    setFocus({ path: tree.path, name: row.name });
    button(row.name)?.focus();
  }

  useEffect(() => {
    // Only folders a listing showed: the panels start from an empty or relative path.
    if (tree.path && tree.path !== '.') history.current = visited(history.current, tree.path);
  }, [tree.path]);
  useLayoutEffect(() => {
    const active = document.activeElement;
    const lost = !active || active === document.body || active === list.current;
    if (!inside.current || !lost) return;
    // An empty folder: the list itself keeps the keys within the panel.
    (stop === null ? list.current : button(stop))?.focus();
  }, [tree.path, stop]);

  const go = useEffectEvent((key: 'up' | -1 | 1) => {
    if (key === 'up') return void tree.go(childPath(tree.path, '..'), lastName(tree.path));
    const step = stepped(history.current, key);
    if (!step) return;
    history.current = step.history;
    void tree.go(step.folder, rowTowards(step.folder, tree.path) ?? undefined);
  });
  useEffect(() => {
    const panel = list.current?.closest('.files');
    if (!panel) return;
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if ((event.target as HTMLElement).closest(editable)) return;
      const which = panelKey(event, isMac);
      if (!which) return;
      // Alt+Left is also the web view's own way back.
      event.preventDefault();
      go(which === 'up' ? 'up' : which === 'back' ? -1 : 1);
    };
    const mouse = (event: MouseEvent) => {
      const by = mouseStep(event.button);
      if (by === null) return;
      // Both halves, or the web view goes back through its own history.
      event.preventDefault();
      if (event.type === 'mouseup') go(by);
    };
    panel.addEventListener('keydown', key as EventListener);
    panel.addEventListener('mousedown', mouse as EventListener);
    panel.addEventListener('mouseup', mouse as EventListener);
    return () => {
      panel.removeEventListener('keydown', key as EventListener);
      panel.removeEventListener('mousedown', mouse as EventListener);
      panel.removeEventListener('mouseup', mouse as EventListener);
    };
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    // Keys in a menu the list opened arrive here through React, from outside the list.
    const from = (event.target as HTMLElement).closest<HTMLElement>('.file-row');
    if (!from || !list.current?.contains(from)) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const typing = event.timeStamp - typed.current.at < typingPause && !!typed.current.text;
    const key = treeKey(event, typing);
    const index = names.indexOf(from.dataset.fileName ?? '');
    const row = tree.rows[index];
    if (!key || !row) return;
    event.preventDefault();
    if (key.kind === 'move') {
      const to = { next: index + 1, previous: index - 1, first: 0, last: names.length - 1 };
      moveTo(tree.rows[to[key.to]]);
    } else if (key.kind === 'right') {
      if (row.directory && !row.expanded) tree.toggle(row.name);
      else if (row.expanded && (tree.rows[index + 1]?.depth ?? 0) > row.depth)
        moveTo(tree.rows[index + 1]);
    } else if (key.kind === 'left') {
      if (row.expanded) tree.toggle(row.name);
      else moveTo(tree.rows[names.indexOf(parentRow(row.name) ?? '')]);
    } else {
      const labels = tree.rows.map((each) => each.label);
      let text = (typing ? typed.current.text : '') + key.text;
      let found = typeAhead(labels, index, text);
      // Letters that lead nowhere start a new name.
      if (found < 0 && text !== key.text) found = typeAhead(labels, index, (text = key.text));
      typed.current = { text, at: event.timeStamp };
      moveTo(tree.rows[found]);
    }
  }
  return {
    stop,
    list: {
      ref: list,
      tabIndex: -1,
      onKeyDown,
      onFocus(event: FocusEvent<HTMLElement>) {
        inside.current = true;
        const name = (event.target as HTMLElement).closest<HTMLElement>('.file-row')?.dataset
          .fileName;
        if (name !== undefined && list.current?.contains(event.target))
          setFocus({ path: tree.path, name });
      },
      onBlur(event: FocusEvent<HTMLElement>) {
        // A row that leaves with its folder takes the focus with it and names nothing.
        const next = event.relatedTarget;
        if (next instanceof Node && !list.current?.contains(next)) inside.current = false;
      },
    },
  };
}

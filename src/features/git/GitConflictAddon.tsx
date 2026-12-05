import { useEffect, useRef, useState } from 'react';
import { tr } from '../../lib/i18n';
import type { EditorAddonProps, EditorLines, LineBar } from '../../lib/editorLines';
import {
  conflictBlocks,
  pickLines,
  sameBlocks,
  type ConflictBlock,
  type ConflictChoice,
} from './gitConflict';
import { useConflictRepo } from './gitConflictStore';
import { named, sideNames } from './gitIntegrate';

/** Opens the two sides of an unresolved file, ours and theirs, in a diff tab. */
export type OpenConflictSides = (root: string, path: string) => void;

const scanDelay = 80;

const linesOf = (editor: EditorLines) =>
  Array.from({ length: editor.lineCount() }, (_, index) => editor.lineText(index + 1));

/**
 * Replaces one block, if the text still has it where it was found. A block the text no longer has
 * is left to the next scan.
 */
function pick(editor: EditorLines, block: ConflictBlock, choice: ConflictChoice) {
  const lines = linesOf(editor);
  const found = conflictBlocks(lines).find(
    (item) => item.start === block.start && item.end === block.end,
  );
  if (found) editor.replaceLines(found.start + 1, found.end + 1, pickLines(lines, found, choice));
}

/**
 * The buttons above each conflict block of a file tab (GV.8): current, incoming, both, compare.
 * Choosing changes only that block, as one step the user can undo; saving stays the user's.
 */
export function GitConflicts({
  editor,
  source,
  path,
  openSides,
}: EditorAddonProps & { openSides: OpenConflictSides }) {
  const [blocks, setBlocks] = useState<ConflictBlock[]>([]);
  const repo = useConflictRepo(source, path);
  // The tab hands a new function on every render; the buttons are drawn again only for new blocks.
  const open = useRef(openSides);
  useEffect(() => {
    open.current = openSides;
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scan = () =>
      setBlocks((old) => {
        const next = conflictBlocks(linesOf(editor));
        return sameBlocks(old, next) ? old : next;
      });
    scan();
    const stop = editor.onEdit(() => {
      clearTimeout(timer);
      timer = setTimeout(scan, scanDelay);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [editor]);

  const progress = repo?.progress;
  const root = repo?.root;
  const relative = repo?.path;
  useEffect(() => {
    const bars: LineBar[] = blocks.map((block) => {
      const names = sideNames(progress, block);
      const choose = (choice: ConflictChoice) => () => pick(editor, block, choice);
      const actions = [
        {
          label: named(tr('git.conflict.current'), names.current),
          run: choose('current'),
        },
        {
          label: named(tr('git.conflict.incoming'), names.incoming),
          run: choose('incoming'),
        },
        { label: tr('git.conflict.both'), run: choose('both') },
      ];
      if (root && relative)
        actions.push({
          label: tr('git.conflict.compare'),
          run: () => open.current(root, relative),
        });
      return { line: block.start + 1, actions };
    });
    editor.setLineBars(bars);
  }, [blocks, editor, progress, root, relative]);

  useEffect(() => () => editor.setLineBars([]), [editor]);
  return null;
}

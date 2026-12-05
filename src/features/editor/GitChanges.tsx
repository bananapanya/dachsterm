import { tr } from '../../lib/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { EditorAddonProps, EditorLines, LineZone } from '../../lib/editorLines';
import { errorText } from '../../lib/ipc';
import { ChangePeek } from './ChangePeek';
import type { DiffChange } from './editorTypes';
import { ConfirmDialog } from './FileDialogs';
import { fileDocument, useFileDirty } from './fileDocuments';
import { getChangesShown, setChangesShown, useChangesShown } from './gitChangesStore';
import {
  applyGitLines,
  linesBlock,
  linesBlockText,
  linesFailureText,
  seenOf,
  type LineOp,
} from './gitLines';
import {
  changeAt,
  changeChoice,
  changeLine,
  kindOf,
  lineChanges,
  markOf,
  nextChange,
  previousChange,
  removedLines,
  sameLines,
} from './lineChanges';
import { useGitBase, type GitBase } from './useGitBase';
import './gitChanges.css';

/** How long typing must pause before the marks follow it. */
const SETTLE = 250;
const none: DiffChange[] = [];

type Peek = {
  base: GitBase;
  index: number;
  change: DiffChange;
  zone: LineZone;
  /** How acting on it failed; empty until it does. */
  message: string;
  focus: boolean;
};

/** The line a change's preview goes after: its last line now, or where its removed lines were. */
const zoneAfter = (c: DiffChange) => (c.modifiedEnd === 0 ? c.modifiedStart : c.modifiedEnd);
const addedCount = (c: DiffChange) =>
  c.modifiedEnd === 0 ? 0 : c.modifiedEnd - c.modifiedStart + 1;

/** Two rows for the head, two for a note, and up to ten for the lines, which scroll past that. */
const peekRows = (c: DiffChange, base: GitBase, note: boolean) =>
  2 + (note ? 2 : 0) + Math.min(Math.max(removedLines(base.base, c).length + addedCount(c), 1), 10);

const textOf = (editor: EditorLines) =>
  Array.from({ length: editor.lineCount() }, (_, i) => editor.lineText(i + 1));

/**
 * Why a change cannot be staged or discarded now, or empty when it can. Git checks the hashes the
 * marks were read with, so a tab with unsaved edits, or one whose file was written since it was
 * read, is stopped here rather than acting on other lines than the user sees.
 */
function blockText(base: GitBase, editor: EditorLines, id: string) {
  const document = fileDocument(id);
  const block =
    linesBlock(base.diff, true, document?.dirty ?? false) ?? (document?.canSave ? null : 'notLive');
  if (block) return linesBlockText(block);
  return sameLines(base.disk, textOf(editor)) ? '' : tr('editor.gitLines.changed');
}

/**
 * Lines changed against Git's index copy in a file tab (GV.2): marks beside the line numbers that
 * follow unsaved edits, and a press on one opens that change between the lines with `stage` and
 * `discard` (GV.1's path). Alt+F5 and Shift+Alt+F5 go through the changes.
 */
export function GitChanges(props: EditorAddonProps) {
  const { id, editor, source } = props;
  const shown = useChangesShown();
  const { base, reading } = useGitBase(props, shown);
  // Drawn again on the first edit and on the save, which stop and allow stage and discard.
  useFileDirty(id);
  const [computed, setComputed] = useState<{ base: GitBase; changes: DiffChange[] } | null>(null);
  const changes = computed && computed.base === base ? computed.changes : none;
  const [peek, setPeek] = useState<Peek | null>(null);
  const [discarding, setDiscarding] = useState<Peek | null>(null);
  const [running, setRunning] = useState(false);
  const current = useRef<Peek | null>(null);
  const latest = useRef({ base, changes });
  useEffect(() => {
    latest.current = { base, changes };
  });

  const show = useCallback((next: Peek | null) => {
    const old = current.current;
    if (old && old.zone !== next?.zone) old.zone.remove();
    current.current = next;
    setPeek(next);
  }, []);
  const close = useCallback(() => show(null), [show]);
  const open = useCallback(
    (index: number, change: DiffChange, message = '', focus = false) => {
      const { base } = latest.current;
      if (!base) return;
      editor.moveCursor(changeLine(change));
      const note = message !== '' || blockText(base, editor, id) !== '';
      const zone = editor.addLineZone(zoneAfter(change), peekRows(change, base, note), close);
      show({ base, index, change, zone, message, focus });
    },
    [editor, id, show, close],
  );
  useEffect(() => () => current.current?.zone.remove(), []);

  useEffect(() => {
    if (source.kind === 'ftp') return;
    return editor.addMenuItem({
      id: 'dachsterm.gitChanges',
      label: shown ? tr('editor.gitChanges.hide') : tr('editor.gitChanges.show'),
      order: 4,
      run: () => setChangesShown(!getChangesShown()),
    });
  }, [editor, shown, source.kind]);

  // The marks follow the text once typing pauses. An edit moves lines under an open preview, so
  // it closes; the editor holds the room back until a composed character is done.
  useEffect(() => {
    // Git's copy was read again. A failed stage reads it too and changes nothing, so the open
    // change stays; any other change of either side may have moved its lines, so it closes.
    const open = current.current;
    if (open && open.base !== base) {
      const same =
        base && sameLines(open.base.base, base.base) && sameLines(open.base.disk, base.disk);
      if (same) show({ ...open, base });
      else close();
    }
    if (!base) {
      editor.setChangeMarks([]);
      return;
    }
    let timer = 0;
    const compute = () => {
      const next = lineChanges(base.base, textOf(editor));
      editor.setChangeMarks(next.map(markOf));
      setComputed({ base, changes: next });
    };
    const schedule = (wait: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(compute, wait);
    };
    schedule(0);
    const off = editor.onEdit(() => {
      if (current.current) close();
      schedule(SETTLE);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [base, editor, show, close]);
  useEffect(() => () => editor.setChangeMarks([]), [editor]);

  useEffect(
    () =>
      editor.onChangeMarkClick((line) => {
        const { changes } = latest.current;
        const index = changeAt(changes, line);
        if (index < 0) return;
        if (current.current?.index === index) close();
        else open(index, changes[index]);
      }),
    [editor, open, close],
  );

  const hasChanges = changes.length > 0;
  useEffect(() => {
    if (!hasChanges) return;
    const go = (pick: typeof nextChange) => () => {
      const { changes } = latest.current;
      const from = current.current;
      const index = pick(changes, from ? changeLine(from.change) : editor.cursorLine());
      if (index >= 0) open(index, changes[index], '', true);
    };
    const offs = [
      editor.addKeyedMenuItem(
        {
          id: 'dachsterm.gitChanges.next',
          label: tr('editor.gitChanges.next'),
          order: 5,
          run: go(nextChange),
        },
        { code: 'F5', alt: true },
      ),
      editor.addKeyedMenuItem(
        {
          id: 'dachsterm.gitChanges.previous',
          label: tr('editor.gitChanges.previous'),
          order: 6,
          run: go(previousChange),
        },
        { code: 'F5', alt: true, shift: true },
      ),
    ];
    return () => offs.forEach((off) => off());
  }, [hasChanges, editor, open]);

  const act = async (op: LineOp, target: Peek) => {
    const block = blockText(target.base, editor, id);
    if (block) return open(target.index, target.change, block);
    setRunning(true);
    try {
      const result = await applyGitLines({
        source,
        root: target.base.root,
        path: target.base.path,
        oldPath: null,
        op,
        untracked: false,
        choice: changeChoice(target.change),
        seen: seenOf(target.base.diff),
      });
      if (result.kind === 'failed')
        return open(target.index, target.change, linesFailureText(result));
      close();
      // The file changed under the tab, which holds no edits of its own: show what it holds now.
      if (op === 'discard') fileDocument(id)?.reload();
    } catch (e) {
      open(target.index, target.change, errorText(e));
    } finally {
      setRunning(false);
    }
  };

  const step = (pick: typeof nextChange) => {
    if (!peek) return;
    const index = pick(changes, changeLine(peek.change));
    if (index >= 0) open(index, changes[index], '', true);
  };
  const live = peek && base && peek.base === base ? peek : null;
  const blocked = live && !reading ? blockText(live.base, editor, id) : '';
  return (
    <>
      {live &&
        createPortal(
          <ChangePeek
            key={`${live.index}:${live.message}`}
            position={live.index + 1}
            total={changes.length}
            kind={kindOf(live.change)}
            removed={removedLines(live.base.base, live.change)}
            added={
              live.change.modifiedEnd === 0
                ? []
                : Array.from({ length: addedCount(live.change) }, (_, i) =>
                    editor.lineText(live.change.modifiedStart + i),
                  )
            }
            note={live.message || blocked}
            busy={blocked !== '' || reading || running}
            focus={live.focus}
            stage={() => void act('stage', live)}
            discard={() => {
              const block = blockText(live.base, editor, id);
              if (block) open(live.index, live.change, block);
              else setDiscarding(live);
            }}
            previous={() => step(previousChange)}
            next={() => step(nextChange)}
            close={close}
          />,
          live.zone.node,
        )}
      {discarding && (
        <ConfirmDialog
          title={tr('editor.gitLines.discardTitle')}
          action={tr('editor.gitLines.discard')}
          cancel={() => setDiscarding(null)}
          confirm={() => {
            const target = discarding;
            setDiscarding(null);
            void act('discard', target);
          }}
        >
          <p>{tr('editor.gitLines.discardBody')}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

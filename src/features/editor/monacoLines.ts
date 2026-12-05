// The editor side of `EditorLines`: what parts added to a file tab, such as Git line authors,
// read from the text and draw on it. With `MonacoEditors.tsx`, the only file that imports the
// editor component (eslint enforces this).
import * as monaco from 'monaco-editor';
import type {
  ChangeMark,
  EditorKey,
  EditorLines,
  EditorMenuItem,
  EndNote,
  LineBar,
  LineEdit,
  LineZone,
} from '../../lib/editorLines';
import type { DiffLines, DiffPick, DiffSideName } from './editorTypes';

const noteClass = 'editor-end-note';
const barClass = 'editor-line-bar';
let barEditors = 0;
const lineBreaks = /\r\n|\r|\n/g;

const linesIn = (text: string) => (text.match(lineBreaks)?.length ?? 0) + 1;

function listeners<T>() {
  const set = new Set<(value: T) => void>();
  return {
    add: (listener: (value: T) => void) => {
      set.add(listener);
      return () => void set.delete(listener);
    },
    tell: (value: T) => set.forEach((listener) => listener(value)),
  };
}

/** How far into the margin's decoration strip a press counts as one on a change mark. Monaco's
 * folding control ignores the same first pixels, so the two never take each other's clicks. */
const markStrip = 4;

/** Each kind of change mark's classes; `editor.css` draws them with the theme's status colors. */
const markClass = (kind: ChangeMark['kind'], above: boolean) =>
  `editor-change editor-change-${kind}${above ? ' editor-change-above' : ''}`;

const keyOf = ({ code, alt, shift }: EditorKey) =>
  (alt ? monaco.KeyMod.Alt : 0) |
  (shift ? monaco.KeyMod.Shift : 0) |
  monaco.KeyCode[code as keyof typeof monaco.KeyCode];

/**
 * The parts of `EditorLines` that show changes against Git (GV.2): marks in the margin, room
 * between lines for a change's removed lines, and menu entries with keys. Marks and the removal
 * of a room wait while a character is composed, so the composed line is never drawn again under
 * the user's hands.
 */
function changeParts(
  editor: monaco.editor.IStandaloneCodeEditor,
  model: monaco.editor.ITextModel,
  composing: () => boolean,
) {
  const marks = editor.createDecorationsCollection();
  const clicks = listeners<number>();
  let waiting: ChangeMark[] | null = null;
  const removals: (() => void)[] = [];
  const escapes: (() => void)[] = [];
  const zoneOpen = editor.createContextKey<boolean>('dachstermLineZone', false);
  let zones = 0;
  // Parts outside the editor may clear their marks after the editor itself has gone.
  let gone = false;
  const draw = (next: ChangeMark[]) => {
    if (gone) return;
    const count = model.getLineCount();
    marks.set(
      next.map(({ kind, from, to }) => {
        const first = Math.min(Math.max(1, from), count);
        const last = Math.min(Math.max(first, to), count);
        return {
          range: new monaco.Range(first, 1, last, 1),
          options: {
            isWholeLine: true,
            linesDecorationsClassName: markClass(kind, kind === 'deleted' && from === 0),
          },
        };
      }),
    );
  };
  const flush = () => {
    if (waiting) draw(waiting);
    waiting = null;
    removals.splice(0).forEach((remove) => remove());
  };
  editor.addCommand(monaco.KeyCode.Escape, () => escapes.at(-1)?.(), 'dachstermLineZone');
  const subscriptions = [
    editor.onDidCompositionEnd(flush),
    editor.onMouseDown((event) => {
      const { target } = event;
      if (target.type !== monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS) return;
      if (!event.event.leftButton) return;
      const into = target.detail.offsetX - (target.element?.offsetLeft ?? 0);
      if (into < markStrip) clicks.tell(target.position.lineNumber);
    }),
  ];
  const parts = {
    moveCursor: (line: number) => {
      const at = Math.min(Math.max(1, line), model.getLineCount());
      editor.setPosition({ lineNumber: at, column: 1 });
      editor.revealLineInCenterIfOutsideViewport(at);
    },
    setChangeMarks: (next: ChangeMark[]) => {
      if (composing()) waiting = next;
      else draw(next);
    },
    onChangeMarkClick: clicks.add,
    addLineZone: (afterLine: number, rows: number, escape: () => void): LineZone => {
      // As Monaco's own peek views: the room is an empty view zone, and what is shown in it is an
      // overlay widget kept over it. View zones are hidden from screen readers and scroll sideways
      // with the text; an overlay is neither.
      const node = document.createElement('div');
      node.className = 'editor-line-zone';
      // Out of sight, but able to take the focus, until the editor draws the room.
      node.style.top = '-100000px';
      if (gone) return { node, remove: () => {} };
      const id = `dachsterm.lineZone.${++zones}`;
      const widget: monaco.editor.IOverlayWidget = {
        getId: () => id,
        getDomNode: () => node,
        getPosition: () => null,
      };
      const place = () => {
        const { width, contentLeft, verticalScrollbarWidth, minimap } = editor.getLayoutInfo();
        const room = width - contentLeft - verticalScrollbarWidth - minimap.minimapWidth;
        node.style.left = `${contentLeft}px`;
        node.style.width = `${Math.max(0, room)}px`;
      };
      let zone = '';
      editor.changeViewZones((accessor) => {
        zone = accessor.addZone({
          afterLineNumber: afterLine,
          heightInLines: rows,
          domNode: document.createElement('div'),
          onDomNodeTop: (top) => {
            node.style.top = `${top}px`;
          },
          onComputedHeight: (height) => {
            node.style.height = `${height}px`;
          },
        });
      });
      editor.addOverlayWidget(widget);
      place();
      const layout = editor.onDidLayoutChange(place);
      escapes.push(escape);
      zoneOpen.set(true);
      // The editor's own keys would act on the text; the room's buttons keep theirs. Function
      // keys still reach the editor, so going to the next change works from inside the room.
      const onKey = (event: KeyboardEvent) => {
        if (!/^F\d+$/.test(event.key)) event.stopPropagation();
        if (event.key === 'Escape') escape();
      };
      node.addEventListener('keydown', onKey);
      let removed = false;
      const remove = () => {
        if (removed) return;
        removed = true;
        node.removeEventListener('keydown', onKey);
        layout.dispose();
        if (gone) return;
        escapes.splice(escapes.indexOf(escape), 1);
        zoneOpen.set(escapes.length > 0);
        // A room that had the focus gives it back to the text, not to the page.
        if (node.contains(document.activeElement)) editor.focus();
        const take = () => {
          if (gone) return;
          editor.removeOverlayWidget(widget);
          editor.changeViewZones((accessor) => accessor.removeZone(zone));
        };
        if (composing()) removals.push(take);
        else take();
      };
      return { node, remove };
    },
    addKeyedMenuItem: ({ id, label, order, run }: EditorMenuItem, key: EditorKey) => {
      const action = editor.addAction({
        id,
        label,
        keybindings: [keyOf(key)],
        contextMenuGroupId: 'dachsterm',
        contextMenuOrder: order,
        run,
      });
      return () => action.dispose();
    },
  };
  return {
    parts,
    dispose: () => {
      subscriptions.forEach((subscription) => subscription.dispose());
      marks.clear();
      gone = true;
    },
  };
}

export function editorLines(
  editor: monaco.editor.IStandaloneCodeEditor,
  model: monaco.editor.ITextModel,
): { lines: EditorLines; dispose: () => void } {
  const edits = listeners<LineEdit[]>();
  const cursor = listeners<number>();
  const clicks = listeners<DOMRect>();
  const decorations = editor.createDecorationsCollection();
  let note: EndNote | null = null;
  // Text drawn into the line being composed would move the composition under the user's hands.
  let composing = false;
  let lastLine = editor.getPosition()?.lineNumber ?? 1;
  const bars = lineBars(editor, model, () => composing);

  const draw = () => {
    if (!note || composing || note.line > model.getLineCount()) {
      decorations.clear();
      return;
    }
    const end = model.getLineMaxColumn(note.line);
    decorations.set([
      {
        range: new monaco.Range(note.line, end, note.line, end),
        options: {
          showIfCollapsed: true,
          after: {
            content: note.text,
            inlineClassName: noteClass,
            cursorStops: monaco.editor.InjectedTextCursorStops.None,
          },
        },
      },
    ]);
  };
  // On the press: the editor draws the line again as it moves the cursor, so the release that
  // makes a click lands on another element.
  const onPress = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target.closest(`.${noteClass}`) : null;
    if (target && event.button === 0) clicks.tell(target.getBoundingClientRect());
  };
  const dom = editor.getDomNode();
  dom?.addEventListener('mousedown', onPress);
  const subscriptions = [
    model.onDidChangeContent((event) =>
      edits.tell(
        event.changes.map((change) => ({
          from: change.range.startLineNumber,
          to: change.range.endLineNumber,
          lines: linesIn(change.text),
        })),
      ),
    ),
    editor.onDidChangeCursorPosition((event) => {
      if (event.position.lineNumber === lastLine) return;
      lastLine = event.position.lineNumber;
      cursor.tell(lastLine);
    }),
    editor.onDidCompositionStart(() => {
      composing = true;
      draw();
    }),
    editor.onDidCompositionEnd(() => {
      composing = false;
      draw();
      bars.draw();
    }),
  ];
  const changes = changeParts(editor, model, () => composing);

  const lines: EditorLines = {
    lineCount: () => model.getLineCount(),
    lineText: (line) =>
      line >= 1 && line <= model.getLineCount() ? model.getLineContent(line) : '',
    cursorLine: () => editor.getPosition()?.lineNumber ?? 1,
    onEdit: edits.add,
    onCursorLine: cursor.add,
    setEndNote: (next) => {
      note = next;
      draw();
    },
    onEndNoteClick: clicks.add,
    addMenuItem: ({ id, label, order, run }) => {
      const action = editor.addAction({
        id,
        label,
        contextMenuGroupId: 'dachsterm',
        contextMenuOrder: order,
        run,
      });
      return () => action.dispose();
    },
    replaceLines: (from, to, lines) => replaceLines(editor, model, from, to, lines),
    setLineBars: bars.set,
    ...changes.parts,
  };
  return {
    lines,
    dispose: () => {
      changes.dispose();
      dom?.removeEventListener('mousedown', onPress);
      subscriptions.forEach((subscription) => subscription.dispose());
      decorations.clear();
      bars.stop();
    },
  };
}

const readOnly = (editor: monaco.editor.IStandaloneCodeEditor) =>
  editor.getOption(monaco.editor.EditorOption.readOnly);

function replaceLines(
  editor: monaco.editor.IStandaloneCodeEditor,
  model: monaco.editor.ITextModel,
  from: number,
  to: number,
  lines: string[],
) {
  const last = model.getLineCount();
  if (readOnly(editor) || from < 1 || to > last || from > to) return;
  const end = (line: number) => model.getLineMaxColumn(line);
  // Removing lines takes one line break with them: the one after, or before the last line.
  const range = lines.length
    ? new monaco.Range(from, 1, to, end(to))
    : to < last
      ? new monaco.Range(from, 1, to + 1, 1)
      : from > 1
        ? new monaco.Range(from - 1, end(from - 1), to, end(to))
        : new monaco.Range(1, 1, to, end(to));
  editor.pushUndoStop();
  editor.executeEdits('dachsterm', [{ range, text: lines.join(model.getEOL()) }]);
  editor.pushUndoStop();
}

/**
 * Rows of buttons above lines, the way code lenses are drawn: a view zone keeps a line's height
 * free above the line, and a content widget in it holds the buttons, which take clicks without
 * moving the cursor. Nothing is drawn into the text, so typing and composing are not disturbed.
 */
function lineBars(
  editor: monaco.editor.IStandaloneCodeEditor,
  model: monaco.editor.ITextModel,
  composing: () => boolean,
) {
  const id = `dachsterm.lineBar.${++barEditors}`;
  let wanted: LineBar[] = [];
  let zones: string[] = [];
  let widgets: monaco.editor.IContentWidget[] = [];
  let stopped = false;
  const draw = () => {
    if (stopped || composing()) return;
    widgets.forEach((widget) => editor.removeContentWidget(widget));
    const lineCount = model.getLineCount();
    const shown = readOnly(editor)
      ? []
      : wanted.filter((bar) => bar.line >= 1 && bar.line <= lineCount && bar.actions.length);
    editor.changeViewZones((zone) => {
      zones.forEach((old) => zone.removeZone(old));
      zones = shown.map((bar) =>
        zone.addZone({
          afterLineNumber: bar.line - 1,
          heightInLines: 1,
          domNode: document.createElement('div'),
          suppressMouseDown: true,
        }),
      );
    });
    const height = editor.getOption(monaco.editor.EditorOption.lineHeight);
    widgets = shown.map((bar, index) => {
      const node = document.createElement('div');
      node.className = barClass;
      node.style.height = `${height}px`;
      for (const action of bar.actions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = action.label;
        if (action.title) button.title = action.title;
        // The press would otherwise take the focus away from the text.
        button.addEventListener('mousedown', (event) => event.preventDefault());
        button.addEventListener('click', () => action.run());
        node.append(button);
      }
      const widget: monaco.editor.IContentWidget = {
        getId: () => `${id}.${index}`,
        getDomNode: () => node,
        getPosition: () => ({
          position: { lineNumber: bar.line, column: 1 },
          preference: [monaco.editor.ContentWidgetPositionPreference.ABOVE],
        }),
        suppressMouseDown: true,
      };
      editor.addContentWidget(widget);
      return widget;
    });
  };
  return {
    draw,
    set: (next: LineBar[]) => {
      wanted = next;
      draw();
    },
    // Removes the bars before the editor goes; an addon cleaning up later then changes nothing.
    stop: () => {
      wanted = [];
      draw();
      stopped = true;
    },
  };
}

/** A selection's lines. One that ends at the start of a line does not take that line. */
function selectedLines(selection: monaco.Selection) {
  const { startLineNumber: start, endLineNumber: end, endColumn } = selection;
  return { start, end: endColumn === 1 && end > start ? end - 1 : end };
}

const diffWait = 5000;

/** The diff editor's side of `DiffLines`: its changes, and menu entries on both sides. */
export function diffLines(diff: monaco.editor.IStandaloneDiffEditor): DiffLines {
  const sides: [DiffSideName, monaco.editor.IStandaloneCodeEditor][] = [
    ['original', diff.getOriginalEditor()],
    ['modified', diff.getModifiedEditor()],
  ];
  const pickOf = (side: DiffSideName, editor: monaco.editor.IStandaloneCodeEditor): DiffPick => ({
    side,
    selections: (editor.getSelections() ?? [])
      .filter((selection) => !selection.isEmpty())
      .map(selectedLines),
    cursor: editor.getPosition()?.lineNumber ?? 1,
  });
  /** The diff is computed in a worker; until then there are no changes to read. */
  const computed = () =>
    new Promise<monaco.editor.ILineChange[]>((resolve) => {
      const now = diff.getLineChanges();
      if (now) return resolve(now);
      const done = (changes: monaco.editor.ILineChange[]) => {
        clearTimeout(timer);
        update.dispose();
        resolve(changes);
      };
      const update = diff.onDidUpdateDiff(() => done(diff.getLineChanges() ?? []));
      const timer = setTimeout(() => done([]), diffWait);
    });
  return {
    changes: async () =>
      (await computed()).map((change) => ({
        originalStart: change.originalStartLineNumber,
        originalEnd: change.originalEndLineNumber,
        modifiedStart: change.modifiedStartLineNumber,
        modifiedEnd: change.modifiedEndLineNumber,
      })),
    addMenuItem: ({ id, label, order, selection, run }) => {
      const actions = sides.map(([side, editor]) =>
        editor.addAction({
          id,
          label,
          contextMenuGroupId: 'dachsterm',
          contextMenuOrder: order,
          // Also what hides the entry from the menu while it does not apply.
          precondition: selection ? 'editorHasSelection' : '!editorHasSelection',
          run: () => run(pickOf(side, editor)),
        }),
      );
      return () => actions.forEach((action) => action.dispose());
    },
  };
}

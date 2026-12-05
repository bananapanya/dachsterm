// The editor side of `EditorLines`: what parts added to a file tab, such as Git line authors,
// read from the text and draw on it. With `MonacoEditors.tsx`, the only file that imports the
// editor component (eslint enforces this).
import * as monaco from 'monaco-editor';
import type { EditorLines, EndNote, LineBar, LineEdit } from '../../lib/editorLines';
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
  };
  return {
    lines,
    dispose: () => {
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

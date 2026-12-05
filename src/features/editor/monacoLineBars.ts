// Rows of buttons between lines and the edit their choices make, for `EditorLines` (GV.8). Like
// `monacoLines.ts`, one of the few files that import the editor component (eslint enforces this).
import * as monaco from 'monaco-editor';
import type { LineBar } from '../../lib/editorLines';

const barClass = 'editor-line-bar';
let barEditors = 0;

const readOnly = (editor: monaco.editor.IStandaloneCodeEditor) =>
  editor.getOption(monaco.editor.EditorOption.readOnly);

export function replaceLines(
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
export function lineBars(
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

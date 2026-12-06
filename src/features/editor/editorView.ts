import { saveSetting } from '../../lib/saveSetting';
// Shared text appearance. A null size follows the active theme.

export type EditorView = { whitespace: boolean; wrap: boolean; fontSize: number | null };
export const editorFontSizes = Array.from({ length: 23 }, (_, index) => 10 + index);

const KEY = 'dachsterm.editor.view';
const defaults: EditorView = { whitespace: false, wrap: false, fontSize: null };

function read(): EditorView {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved && typeof saved === 'object') {
      const { whitespace, wrap, fontSize } = saved as Record<string, unknown>;
      return {
        whitespace: whitespace === true,
        wrap: wrap === true,
        fontSize:
          typeof fontSize === 'number' && editorFontSizes.includes(fontSize) ? fontSize : null,
      };
    }
  } catch {
    // Unreadable or blocked storage is the same as never having chosen.
  }
  return defaults;
}

let view: EditorView | null = null;
const listeners = new Set<() => void>();

export function getEditorView(): EditorView {
  return (view ??= read());
}

export function subscribeEditorView(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function setEditorView(change: Partial<EditorView>) {
  view = { ...getEditorView(), ...change };
  saveSetting(KEY, JSON.stringify(view));
  listeners.forEach((listener) => listener());
}

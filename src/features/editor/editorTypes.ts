// What the app may know about the editor. No type here names the editor component, so replacing
// the component stays inside `MonacoEditors.tsx`.
import type { EditorLines } from '../../lib/editorLines';

export type LineBreak = 'LF' | 'CRLF';
export type Indent = { tabs: boolean; size: number };

export type EditorHandle = {
  focus(): void;
  find(): void;
  /** The editor's text; the modified side for a diff. */
  getValue(): string;
  /** Names the text as it is now. Undo back to it returns the same value. */
  version(): number;
  /** Records that the text at `version` is what the file holds. */
  markClean(version: number): void;
  /** Rewrites every line break. One undo step, and it counts as an edit. */
  setLineBreak(lineBreak: LineBreak): void;
  /** Rewrites leading whitespace, and how new lines are indented. */
  setIndent(indent: Indent): Promise<void>;
  /** Scrolls a line (from 1) to the middle and selects it, without taking the focus. */
  revealLine(line: number): void;
} & EditorLines;

export type CodeEditorProps = {
  defaultFontSize?: 'small' | 'body';
  /** Compact editor for an address field. Pasted line breaks are collapsed. */
  singleLine?: boolean;
  /** Enter in a single-line editor. */
  onSubmit?: () => void;
  placeholder?: string;
  hints?: import('../../lib/editorHints').EditorHints;
  jsonSchema?: object;
  /** Replaces the text when it differs from the editor's, without reporting a change. */
  value: string;
  language?: string;
  readOnly?: boolean;
  ariaLabel?: string;
  /** Reports that the user changed the text. Read it with `EditorHandle.getValue`. */
  onChange?: () => void;
  /** Whether the text differs from the last `markClean`, each time that changes. */
  onDirtyChange?: (dirty: boolean) => void;
  /** Ctrl/Cmd+S inside the editor. */
  onSave?: () => void;
  onReady?: (handle: EditorHandle) => void;
};

export type DiffLayout = 'split' | 'inline';

export type DiffSideName = 'original' | 'modified';

/** One change the diff shows, in lines from 1. A side without lines has `end` 0 and `start` the
 * line it follows (0 before the first). */
export type DiffChange = {
  originalStart: number;
  originalEnd: number;
  modifiedStart: number;
  modifiedEnd: number;
};

/** Where a diff's menu was opened: the side, its non-empty selections and the cursor's line. */
export type DiffPick = {
  side: DiffSideName;
  selections: { start: number; end: number }[];
  cursor: number;
};

export type DiffMenuItem = {
  id: string;
  label: string;
  order: number;
  /** Shown only while a side has a selection, or only while it has none. */
  selection: boolean;
  run: (pick: DiffPick) => void;
};

/** What a diff tab may read from its two sides and add to their right-click menus (GV.1). */
export type DiffLines = {
  goToChange(direction: 'next' | 'previous'): void;
  /** The divider and computed changes can both move while the same diff stays open. */
  observeView(update: (view: { dividerOffset: number; count: number }) => void): () => void;
  /** Once the diff has been computed. */
  changes(): Promise<DiffChange[]>;
  /** On both sides, until the returned function removes it. */
  addMenuItem(item: DiffMenuItem): () => void;
};

export type DiffEditorProps = {
  defaultFontSize?: 'small' | 'body';
  original: string;
  modified: string;
  language?: string;
  layout: DiffLayout;
  /** Whether the modified side is read-only. The original side always is. */
  readOnly?: boolean;
  ariaLabel?: string;
  onChange?: () => void;
  /** Whether the modified side differs from the last `markClean`, each time that changes. */
  onDirtyChange?: (dirty: boolean) => void;
  onSave?: () => void;
  onReady?: (handle: EditorHandle) => void;
  onDiffReady?: (lines: DiffLines) => void;
};

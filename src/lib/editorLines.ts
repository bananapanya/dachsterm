// How parts outside the editor feature, such as Git line authors (GV.3) and change marks (GV.2),
// read a file tab's text and draw on it. The editor implements it; the app hands the parts in.
import type { ReactNode } from 'react';
import type { Source } from './source';

/** Lines `from`..`to` (from 1, inclusive) of the text before an edit became `lines` lines. */
export type LineEdit = { from: number; to: number; lines: number };

/** Faint text after the end of one line, such as who wrote it. It is not part of the text. */
export type EndNote = { line: number; text: string };

export type EditorMenuItem = { id: string; label: string; order: number; run: () => void };

/**
 * A change against what Git holds (GV.2), drawn beside the line numbers: lines `from`..`to`, or
 * for `deleted` the line the removed lines followed (0: they were above the first line).
 */
export type ChangeMark = { kind: 'added' | 'modified' | 'deleted'; from: number; to: number };

/** A function key, with Alt or Shift, that runs an editor menu entry. */
export type EditorKey = { code: `F${number}`; alt?: boolean; shift?: boolean };

/** Room between two lines for a part's own view, such as a change's removed lines. */
export type LineZone = { node: HTMLElement; remove: () => void };

/**
 * What the parts a file tab adds to its editor (`EditorAddons`) read and draw. Lines count from 1.
 * Listeners return a function that removes them.
 */
export type EditorLines = {
  lineCount(): number;
  lineText(line: number): string;
  cursorLine(): number;
  /** Each change to the text, in the lines of the text before it, as the user makes it. */
  onEdit(listener: (edits: LineEdit[]) => void): () => void;
  onCursorLine(listener: (line: number) => void): () => void;
  /** One note at a time; null removes it. Hidden while an input method composes a character. */
  setEndNote(note: EndNote | null): void;
  /** A click on the note, with where it is drawn. */
  onEndNoteClick(listener: (anchor: DOMRect) => void): () => void;
  /** Puts the cursor at the start of a line and scrolls it into view, selecting nothing. */
  moveCursor(line: number): void;
  /** Replaces every change mark. Held back while an input method composes a character. */
  setChangeMarks(marks: ChangeMark[]): void;
  /** A press on the change marks' strip of the margin, by line, marked or not. */
  onChangeMarkClick(listener: (line: number) => void): () => void;
  /**
   * Room `rows` lines high after line `afterLine` (0: above the first), until removed. Escape in
   * the editor or in the room calls `escape`. Removed only once no character is being composed.
   */
  addLineZone(afterLine: number, rows: number, escape: () => void): LineZone;
  /** An entry in the right-click menu that `key` also runs while the editor has the focus. */
  addKeyedMenuItem(item: EditorMenuItem, key: EditorKey): () => void;
  /** An entry in the editor's right-click menu, until the returned function removes it. */
  addMenuItem(item: EditorMenuItem): () => void;
};

/** What a file tab gives the parts the app adds to its text editor, such as line authors (GV.3). */
export type EditorAddonProps = {
  /** The tab's ID. */
  id: string;
  editor: EditorLines;
  source: Source;
  path: string;
  /** The encoding the tab read the file with. */
  encoding: string;
  /** Counts this tab's saves, so a part can read the saved file again. */
  saves: number;
};

/** Rendered inside a text file tab once its editor is ready. */
export type EditorAddons = (props: EditorAddonProps) => ReactNode;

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

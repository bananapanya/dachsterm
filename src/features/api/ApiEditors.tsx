import { createContext, useContext, type ComponentType } from 'react';

export const apiEditorFontSize = 'small';

type Editor = {
  value: string;
  singleLine?: boolean;
  onSubmit?: () => void;
  placeholder?: string;
  hints?: import('../../lib/editorHints').EditorHints;
  jsonSchema?: object;
  language?: string;
  ariaLabel?: string;
  readOnly?: boolean;
  onChange?: () => void;
  onSave?: () => void;
  onReady?: (handle: { getValue(): string; focus(): void; find?(): void }) => void;
};
type Diff = {
  original: string;
  modified: string;
  layout: 'split' | 'inline';
  language?: string;
  readOnly?: boolean;
  ariaLabel?: string;
};

export const ApiEditors = createContext<{
  CodeEditor: ComponentType<Editor>;
  DiffEditor: ComponentType<Diff>;
  Pdf: ComponentType<{ data: string; fail: (message: string) => void }>;
} | null>(null);

export function useApiEditors() {
  const editors = useContext(ApiEditors);
  if (!editors) throw new Error('Missing API editor provider');
  return editors;
}

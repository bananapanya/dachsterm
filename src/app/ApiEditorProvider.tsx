import { ApiEditors } from '../features/api/ApiEditors';
import { CodeEditor, DiffEditor } from '../features/editor/CodeEditor';
import { DocumentPreview } from '../features/editor/DocumentPreview';
import type { ReactNode } from 'react';

function Pdf({ data, fail }: { data: string; fail: (message: string) => void }) {
  return (
    <DocumentPreview format="pdf" data={data} path="response.pdf" name="response.pdf" fail={fail} />
  );
}
const editors = { CodeEditor, DiffEditor, Pdf };
export function ApiEditorProvider({ children }: { children: ReactNode }) {
  return <ApiEditors value={editors}>{children}</ApiEditors>;
}

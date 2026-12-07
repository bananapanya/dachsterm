import { ApiEditors, apiEditorFontSize } from '../features/api/ApiEditors';
import { CodeEditor, DiffEditor } from '../features/editor/CodeEditor';
import { DocumentPreview } from '../features/editor/DocumentPreview';
import type { ComponentProps, ReactNode } from 'react';

function Pdf({ data, fail }: { data: string; fail: (message: string) => void }) {
  return (
    <DocumentPreview format="pdf" data={data} path="response.pdf" name="response.pdf" fail={fail} />
  );
}
const editors = {
  CodeEditor: (props: ComponentProps<typeof CodeEditor>) => (
    <CodeEditor {...props} defaultFontSize={apiEditorFontSize} />
  ),
  DiffEditor: (props: ComponentProps<typeof DiffEditor>) => (
    <DiffEditor {...props} defaultFontSize={apiEditorFontSize} />
  ),
  Pdf,
};
export function ApiEditorProvider({ children }: { children: ReactNode }) {
  return <ApiEditors value={editors}>{children}</ApiEditors>;
}

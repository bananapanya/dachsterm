import type { ComponentProps } from 'react';
import RequestPane from '../features/api/request/RequestPane';
import { ApiEditorProvider } from './ApiEditorProvider';
export default function ApiWorkspacePane(props: ComponentProps<typeof RequestPane>) {
  return (
    <ApiEditorProvider>
      <RequestPane {...props} />
    </ApiEditorProvider>
  );
}

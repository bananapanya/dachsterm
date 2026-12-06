import type { ComponentProps } from 'react';
import MockPane from '../features/api/mock/MockPane';
import { ApiEditorProvider } from './ApiEditorProvider';
export default function ApiMockWorkspacePane(props: ComponentProps<typeof MockPane>) {
  return (
    <ApiEditorProvider>
      <MockPane {...props} />
    </ApiEditorProvider>
  );
}

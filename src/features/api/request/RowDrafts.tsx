import { useState, type ReactNode } from 'react';
import { RowDraftsContext } from './useEditableRows';

// Sections unmount while another section is open. Drafts belong to a single request tab.
export function RowDrafts({ children }: { children: ReactNode }) {
  const [rows] = useState(() => new Map<string, unknown>());
  return <RowDraftsContext.Provider value={rows}>{children}</RowDraftsContext.Provider>;
}

import { useState } from 'react';
import type { ApiOpenMode, ApiRequestLocation } from '../features/api/collections/model';
import type { MeasurementSeed } from '../features/api/load/measurementSeed';
import type { RequestData } from '../features/api/request/model';
import { isBlankDraft } from '../features/api/request/draft';
import type { Workspace } from './useWorkspaceLayout';
import { replacedPreview } from './workspaceTabs';
import { tabKey, type TabRef } from './workspaceLayout';

export type ApiEntry = ApiRequestLocation & {
  id: string;
  dirty: boolean;
  running?: boolean;
  initial?: RequestData;
  measurement?: MeasurementSeed;
  sourceTab?: string;
  sourceLocation?: ApiRequestLocation;
  production?: string | null;
};

type Location = ApiRequestLocation & Pick<ApiEntry, 'measurement' | 'sourceTab' | 'sourceLocation'>;
export function useApiDocuments(workspace: Workspace, closeDrawer: () => void) {
  const [entries, setEntries] = useState<ApiEntry[]>([]);

  function show(entry: ApiEntry, preview: boolean) {
    const tab = { kind: 'api' as const, id: entry.id, preview };
    const previous = replacedPreview(workspace.layout, tab);
    setEntries((old) => [
      ...old.filter((e) => tabKey({ kind: 'api', id: e.id }) !== previous),
      entry,
    ]);
    if (preview) workspace.openDocument(tab);
    else workspace.open(tab);
  }

  function draft(
    initial: RequestData,
    root: string,
    keepSidebar = false,
    history?: ApiRequestLocation,
    preview = false,
  ) {
    show(
      {
        root,
        path: history?.path ?? '',
        name: initial.name,
        method: initial.method,
        initial,
        id: crypto.randomUUID(),
        historyId: history?.historyId,
        historySnapshot: history?.historySnapshot,
        historyEnvironment: history?.historyEnvironment,
        dirty: history?.historyId === undefined && !isBlankDraft(initial),
      },
      preview,
    );
    if (!keepSidebar) closeDrawer();
  }

  function open(location: Location, mode: ApiOpenMode = 'keep') {
    const existing =
      mode !== 'new' &&
      entries.find((entry) => {
        if (location.initial)
          return (
            location.historyId !== undefined &&
            entry.historyId === location.historyId &&
            entry.root === location.root
          );
        return (
          !entry.initial &&
          !entry.measurement &&
          entry.root === location.root &&
          entry.path === location.path &&
          entry.documentKind === location.documentKind
        );
      });
    if (existing) {
      const tab: TabRef = { kind: 'api', id: existing.id };
      workspace.open(tab);
      if (mode !== 'preview') workspace.pinDocument(tabKey(tab));
      closeDrawer();
      return;
    }
    // Stateful tools own connections, listeners or runs. Only ordinary HTTP documents are previews.
    const preview = mode === 'preview' && !location.documentKind && location.method !== 'TCP';
    if (location.initial) draft(location.initial, location.root, false, location, preview);
    else {
      show({ ...location, id: crypto.randomUUID(), dirty: false }, preview);
      closeDrawer();
    }
  }
  return { entries, setEntries, open, draft };
}

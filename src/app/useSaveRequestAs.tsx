import { lazy, Suspense, useRef, useState } from 'react';
import { parentOf, type OpenApiRequest } from '../features/api/collections/model';
import {
  storeRequest,
  storeDefaultRequest,
  type RequestFolder,
} from '../features/api/collections/requestFolder';
import type { DraftLocation } from '../features/api/request/useRequest';
import type { RequestData } from '../features/api/request/model';

const SaveDraftDialog = lazy(() => import('../features/api/collections/SaveDraftDialog'));
type Choice = { initialRoot: string; initialParent?: string; document: RequestData };

export function useSaveRequestAs() {
  const [choice, setChoice] = useState<Choice | null>(null);
  const pending = useRef<((result: DraftLocation | null) => void) | null>(null);
  function choose(document: RequestData, initialRoot: string, initialParent?: string) {
    if (pending.current) return Promise.resolve(null);
    return new Promise<DraftLocation | null>((resolve) => {
      pending.current = resolve;
      setChoice({ document, initialRoot, initialParent });
    });
  }
  return {
    async copy(document: RequestData, source: DraftLocation, open: OpenApiRequest) {
      const location = await choose(document, source.root, parentOf(source.path));
      if (location)
        open({
          ...location,
          name: location.path
            .split('/')
            .at(-1)!
            .replace(/\.req\.json$/, ''),
          method: document.method,
        });
    },
    store(document: RequestData, root: string, folder?: RequestFolder, chooseName = false) {
      if (folder) return storeRequest(folder, document);
      return chooseName ? choose(document, root) : storeDefaultRequest(document, root);
    },
    dialog: choice && (
      <Suspense fallback={null}>
        <SaveDraftDialog
          {...choice}
          copy
          finish={(location) => {
            pending.current?.(location);
            pending.current = null;
            setChoice(null);
          }}
        />
      </Suspense>
    ),
  };
}

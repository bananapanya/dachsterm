import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import type { CollectionTree, OpenCollection } from './model';

export async function readCollections() {
  const roots = await call<string[]>('api_collection_list');
  return Promise.all(
    roots.map(async (root): Promise<OpenCollection> => {
      try {
        return { root, tree: await call<CollectionTree>('api_tree', { root }), error: null };
      } catch (failure) {
        // Keep a missing/moved collection available to close or find again.
        return { root, tree: null, error: errorText(failure) };
      }
    }),
  );
}

export function useCollections() {
  const locale = useLocale();
  const [collections, setCollections] = useState<OpenCollection[] | null>(null);
  const [problem, setProblem] = useState('');
  const revision = useRef<symbol | null>(null);
  const refresh = useCallback(() => {
    const request = Symbol();
    revision.current = request;
    return readCollections().then(
      (next) => {
        if (revision.current === request) {
          window.dispatchEvent(new Event('dachsterm-api-reread'));
          setCollections(next);
          setProblem('');
        }
      },
      (failure: unknown) => {
        if (revision.current === request) setProblem(errorText(failure));
      },
    );
  }, []);

  useEffect(() => {
    void refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('dachsterm-api-changed', refresh);
    return () => {
      revision.current = null;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('dachsterm-api-changed', refresh);
    };
  }, [refresh, locale]);
  return { collections, problem, setProblem, refresh };
}

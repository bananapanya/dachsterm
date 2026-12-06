import { useEffect, useMemo, useState } from 'react';
import { call, errorText } from '../../../lib/ipc';
import type { OpenCollection } from '../collections/model';
import { query, savedEvent } from '../load/model';
import { mockChanged } from './model';

export type SidebarDocument = {
  kind: 'mock' | 'load';
  name: string;
  live?: { port: number; count: number } | null;
};
type MockItem = Pick<SidebarDocument, 'name' | 'live'>;
type Catalog = { root: string; documents: SidebarDocument[]; error: string };

export function useCollectionCatalog(collections: OpenCollection[] | null) {
  const [catalogs, setCatalogs] = useState<Catalog[]>([]);
  const roots = useMemo(
    () => (collections ?? []).filter((c) => c.tree).map((c) => c.root),
    [collections],
  );
  useEffect(() => {
    let active = true,
      pending = false,
      reading = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      if (reading) {
        pending = true;
        return;
      }
      reading = true;
      clearTimeout(timer);
      const next = await Promise.all(
        roots.map(async (root): Promise<Catalog> => {
          const [mocks, loads] = await Promise.allSettled([
            call<MockItem[]>('api_mock_list', { root }),
            query<string[]>(root, 'list'),
          ]);
          const documents: SidebarDocument[] = [];
          if (mocks.status === 'fulfilled')
            for (const m of mocks.value) documents.push({ ...m, kind: 'mock' });
          if (loads.status === 'fulfilled')
            for (const name of loads.value) documents.push({ name, kind: 'load' });
          const failure = [mocks, loads].find((r) => r.status === 'rejected');
          return {
            root,
            documents,
            error: failure?.status === 'rejected' ? errorText(failure.reason) : '',
          };
        }),
      );
      reading = false;
      if (!active) return;
      setCatalogs(next);
      if (pending) {
        pending = false;
        void refresh();
      } else if (next.some((c) => c.documents.some((m) => m.live)))
        timer = setTimeout(refresh, 1500);
    }
    void refresh();
    for (const event of [mockChanged, savedEvent]) window.addEventListener(event, refresh);
    return () => {
      active = false;
      clearTimeout(timer);
      for (const event of [mockChanged, savedEvent]) window.removeEventListener(event, refresh);
    };
  }, [roots]);
  return catalogs;
}

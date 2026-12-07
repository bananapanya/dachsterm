import { useEffect, useMemo, useState } from 'react';
import { call, errorText } from '../../../lib/ipc';
import type { OpenCollection } from '../collections/model';
import { mockChanged } from './model';

export type SidebarDocument = {
  name: string;
  bind?: string;
  port?: number;
  protocol?: 'http' | 'https';
  routeCount?: number;
  error?: string;
  live?: { port: number; count: number } | null;
};
export type MockCatalog = { root: string; documents: SidebarDocument[]; error: string };

export function useCollectionCatalog(collections: OpenCollection[] | null) {
  const [catalogs, setCatalogs] = useState<MockCatalog[]>([]);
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
        roots.map(async (root): Promise<MockCatalog> => {
          try {
            const documents = await call<SidebarDocument[]>('api_mock_list', { root });
            return { root, documents, error: '' };
          } catch (error) {
            return { root, documents: [], error: errorText(error) };
          }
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
    window.addEventListener(mockChanged, refresh);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener(mockChanged, refresh);
    };
  }, [roots]);
  return catalogs;
}

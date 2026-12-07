import { useEffect, useState } from 'react';
import { matchesRequest, rowKey, type ActiveCollectionItem } from './model';
import { expandFiledFolder, onRequestFiled } from './requestFolder';
import type { ApiSidebarView } from './SidebarActions';

export function useTreeNavigation(active: ActiveCollectionItem, activation: number) {
  const [expansion, setExpansion] = useState(new Map<string, boolean>());
  const [query, setQuery] = useState('');
  const [view, setView] = useState<ApiSidebarView>('collections');
  const activeKey = active?.key ?? null;
  const revision = JSON.stringify([active?.id, activeKey, activation]);
  const [last, setLast] = useState<{ revision: string; activation: number } | null>(null);
  if (last?.revision !== revision) {
    const explicit = last !== null && last.activation !== activation;
    setLast({ revision, activation });
    if (active) {
      setExpansion((old) => expandFiledFolder(old, active));
      // An explicit click, including on the already-open tab, reveals it in Collections.
      // Opening a history entry leaves the user's history list in place.
      if (explicit) setView('collections');
      if (
        (explicit || view === 'collections') &&
        query &&
        !matchesRequest(active.name, active.method, query)
      )
        setQuery('');
    }
  }
  useEffect(
    () =>
      onRequestFiled((folder) => {
        setView('collections');
        setQuery('');
        setExpansion((current) => expandFiledFolder(current, folder));
      }),
    [],
  );
  const expand = (root: string, path: string, opened = true) =>
    setExpansion((current) => new Map(current).set(rowKey(root, path), opened));
  return { view, setView, query, setQuery, expansion, expand, activeKey, revision };
}

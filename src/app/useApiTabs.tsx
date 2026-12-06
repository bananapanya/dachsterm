import { lazy, Suspense, useState } from 'react';
import { defaultChoice, Dialog } from '../components/Dialog';
import { tr } from '../lib/i18n';
import { PlainTab } from './GroupTabBar';
import type { Workspace } from './useWorkspaceLayout';
import { tabKey, type TabRef } from './workspaceLayout';
import type { ApiRequestLocation } from '../features/api/collections/model';

const VariablePane = lazy(() => import('../features/api/variables/VariablePane'));
const ApiPane = lazy(() => import('./ApiWorkspacePane'));
type ApiTab = Extract<TabRef, { kind: 'api' }>;
type Entry = ApiRequestLocation & { id: string; dirty: boolean; production?: string | null };
const ref = (id: string): ApiTab => ({ kind: 'api', id });

export function useApiTabs(workspace: Workspace, closeDrawer: () => void) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [confirm, setConfirm] = useState<{
    title: string;
    finish: (discard: boolean) => void;
  } | null>(null);
  const hasUnsaved = entries.some((e) => e.dirty);
  const find = (key: string) => entries.find((e) => tabKey(ref(e.id)) === key);
  const forget = (entry: Entry) => {
    setEntries((old) => old.filter((e) => e.id !== entry.id));
    workspace.close(tabKey(ref(entry.id)));
  };
  const close = (key: string) => {
    const entry = find(key);
    if (!entry) return false;
    if (entry.dirty)
      setConfirm({
        title: entry.name,
        finish: (discard) => {
          if (discard) forget(entry);
        },
      });
    else forget(entry);
    return true;
  };
  function update(
    id: string,
    patch: Partial<Pick<Entry, 'dirty' | 'method' | 'name' | 'production'>>,
  ) {
    setEntries((old) => {
      const entry = old.find((e) => e.id === id);
      if (!entry || Object.entries(patch).every(([k, v]) => entry[k as keyof typeof patch] === v))
        return old;
      return old.map((e) => (e.id === id ? { ...e, ...patch } : e));
    });
  }
  const finish = (discard: boolean) => {
    confirm?.finish(discard);
    setConfirm(null);
  };
  function open(location: ApiRequestLocation, newTab = false) {
    const current =
      !newTab &&
      entries.find(
        (e) =>
          e.root === location.root &&
          e.path === location.path &&
          e.documentKind === location.documentKind,
      );
    const id = current ? current.id : crypto.randomUUID();
    if (!current) setEntries((old) => [...old, { ...location, id, dirty: false }]);
    workspace.open(ref(id));
    closeDrawer();
  }
  return {
    order: entries.map((e) => ref(e.id)),
    hasUnsaved,
    close,
    open,
    relocate(root: string, path: string, next: string) {
      setEntries((old) =>
        old.map((e) =>
          e.root === root && (e.path === path || e.path.startsWith(path + '/'))
            ? { ...e, path: next + e.path.slice(path.length) }
            : e,
        ),
      );
    },
    title: (key: string) => find(key)?.name,
    confirmClose: () =>
      !hasUnsaved ||
      new Promise<boolean>((finish) =>
        setConfirm({
          title: entries
            .filter((e) => e.dirty)
            .map((e) => e.name)
            .join(', '),
          finish,
        }),
      ),
    renderTab(tab: ApiTab, active: boolean, select: () => void) {
      const entry = find(tabKey(tab));
      return (
        entry && (
          <PlainTab
            tabKey={tabKey(tab)}
            title={`${entry.method ?? ''} ${entry.name}`.trim()}
            active={active}
            dirty={entry.dirty}
            badge={
              entry.production && (
                <span className="api-production" title={tr('api.vars.production')}>
                  {' '}
                  ⚠ {entry.production}
                </span>
              )
            }
            select={select}
            close={() => close(tabKey(tab))}
          />
        )
      );
    },
    renderCell(tab: ApiTab, active: boolean) {
      const entry = find(tabKey(tab));
      return (
        entry && (
          <Suspense fallback={null}>
            {entry.documentKind === 'variables' ? (
              <VariablePane
                key={entry.root + '|' + entry.path}
                root={entry.root}
                path={entry.path}
                active={active}
                onDirtyChange={(dirty) => update(tab.id, { dirty })}
              />
            ) : (
              <ApiPane
                root={entry.root}
                path={entry.path}
                active={active}
                onEditEnvironment={() =>
                  open({
                    root: entry.root,
                    path: '',
                    method: null,
                    name: tr('api.vars.environments'),
                    documentKind: 'variables',
                  })
                }
                onDirtyChange={(dirty) => update(tab.id, { dirty })}
                onMetadata={(method, name, production) =>
                  update(tab.id, { method, name, production })
                }
              />
            )}
          </Suspense>
        )
      );
    },
    dialog: confirm && (
      <Dialog
        size="small"
        title={tr('api.discardTitle')}
        description={confirm.title}
        close={() => finish(false)}
      >
        <div className="form-actions">
          <button ref={defaultChoice} onClick={() => finish(false)}>
            {tr('common.cancel')}
          </button>
          <button onClick={() => finish(true)}>{tr('api.discard')}</button>
        </div>
      </Dialog>
    ),
  };
}

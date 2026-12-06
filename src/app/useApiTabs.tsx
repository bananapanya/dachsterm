import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { defaultChoice, Dialog } from '../components/Dialog';
import { tr } from '../lib/i18n';
import { PlainTab } from './GroupTabBar';
import { focusSelectedTab } from './WorkspaceGrid';
import type { Workspace } from './useWorkspaceLayout';
import { tabKey, type TabRef } from './workspaceLayout';
import type { ApiRequestLocation } from '../features/api/collections/model';

import type { HandoffOf } from '../lib/handoff';
import type { Profile } from '../lib/ipc';
import type { VaultReady } from '../lib/useSource';
import type { RequestData } from '../features/api/request/model';
import { blankRequest, isBlankDraft } from '../features/api/request/draft';
import { storeRequest } from '../features/api/collections/requestFolder';
import type { DraftLocation } from '../features/api/request/useRequest';
import { restoreMocks } from '../features/api/mock/restore';
import { measurementSeed, type MeasurementSeed } from '../features/api/load/measurementSeed';
const LoadPane = lazy(() => import('../features/api/load/LoadPane'));
const ServerMeasurement = lazy(() => import('../features/api/load/ServerMeasurement'));
const RunnerPane = lazy(() => import('../features/api/runner/RunnerPane'));
const MockPane = lazy(() => import('./ApiMockWorkspacePane'));
const SaveDraftDialog = lazy(() => import('../features/api/collections/SaveDraftDialog'));
const VariablePane = lazy(() => import('../features/api/variables/VariablePane'));
const TcpPane = lazy(() => import('../features/api/tcp/TcpPane'));
const ApiPane = lazy(() => import('./ApiWorkspacePane'));
type ApiTab = Extract<TabRef, { kind: 'api' }>;
type Entry = ApiRequestLocation & {
  id: string;
  dirty: boolean;
  initial?: RequestData;
  measurement?: MeasurementSeed;
  production?: string | null;
};
const ref = (id: string): ApiTab => ({ kind: 'api', id });

export function useApiTabs(
  workspace: Workspace,
  closeDrawer: () => void,
  sources: { profiles: Profile[]; live(id: string): boolean; vaultReady: VaultReady },
  showSidebar: () => void,
  fail: (message: string) => void,
) {
  useEffect(() => {
    void restoreMocks(fail);
  }, [fail]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const recent = useRef<string[]>([]);
  const [saveAs, setSaveAs] = useState<{
    root: string;
    document: RequestData;
    finish(location: DraftLocation | null): void;
  } | null>(null);
  const [sidebarTask, setSidebarTask] = useState<{ action: 'find' | 'import' } | null>(null);
  const [confirm, setConfirm] = useState<{
    title: string;
    finish: (discard: boolean) => void;
  } | null>(null);
  const hasUnsaved = entries.some((e) => e.dirty);
  const find = (key: string) => entries.find((e) => tabKey(ref(e.id)) === key);
  const forget = (entry: Entry) => {
    recent.current = recent.current.filter((id) => id !== entry.id);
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
  function open(location: ApiRequestLocation & { measurement?: MeasurementSeed }, newTab = false) {
    if (location.initial) {
      draft(location.initial, location.root);
      return;
    }
    const current =
      !newTab &&
      entries.find(
        (e) =>
          !e.measurement &&
          e.root === location.root &&
          e.path === location.path &&
          e.documentKind === location.documentKind,
      );
    const id = current ? current.id : crypto.randomUUID();
    if (!current) setEntries((old) => [...old, { ...location, id, dirty: false }]);
    workspace.open(ref(id));
    closeDrawer();
  }
  function draft(initial: RequestData, root: string, keepSidebar = false) {
    const id = crypto.randomUUID();
    setEntries((old) => [
      ...old,
      {
        root,
        path: '',
        name: initial.name,
        method: initial.method,
        initial,
        id,
        dirty: !isBlankDraft(initial),
      },
    ]);
    workspace.open(ref(id));
    if (!keepSidebar) closeDrawer();
  }
  function openMeasurement(measurement?: MeasurementSeed) {
    open(
      {
        root: '',
        path: '',
        name: tr('api.load.serverMeasurement'),
        method: null,
        documentKind: 'serverMeasurement',
        measurement,
      },
      !!measurement,
    );
  }
  const focused = find(workspace.focusedGroup.active ?? '');
  const focusedId = focused?.id;
  useEffect(() => {
    if (focusedId) recent.current = [focusedId, ...recent.current.filter((id) => id !== focusedId)];
  }, [focusedId]);
  const receive = ({ url, profileId }: HandoffOf<'apiRequest'>) =>
    draft(
      {
        name: tr('api.newDraft'),
        method: 'GET',
        url,
        settings: { origin: profileId ?? 'local' },
      },
      focused?.root ?? '',
    );
  return {
    receive,
    enter(keepSidebar: boolean) {
      const entry = focused ?? entries.find((e) => e.id === recent.current[0]) ?? entries.at(-1);
      if (entry) {
        workspace.open(ref(entry.id));
        if (!keepSidebar) closeDrawer();
      } else {
        draft(blankRequest(), '', keepSidebar);
      }
      if (!keepSidebar) focusSelectedTab();
    },
    sidebarTask,
    originAccess: sources,
    sidebarDone: () => setSidebarTask(null),
    actions: {
      newRequest: () => draft(blankRequest(), focused?.root ?? ''),
      openServerMeasurement: () => openMeasurement(),
      sidebar: (action: 'find' | 'import') => {
        setSidebarTask({ action });
        showSidebar();
      },
      requestFocused: !!focused && !focused.documentKind,
      mockFocused: focused?.documentKind === 'mock',
      toggleMock: () => window.dispatchEvent(new Event('dachsterm.api.toggleMock')),
      environment: () =>
        requestAnimationFrame(() => window.dispatchEvent(new Event('dachsterm.api.environment'))),
    },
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
            {entry.documentKind === 'serverMeasurement' ? (
              <ServerMeasurement initial={entry.measurement} />
            ) : entry.documentKind === 'load' ? (
              <LoadPane
                root={entry.root}
                name={entry.name}
                active={active}
                profiles={sources.profiles}
                live={sources.live}
                dirty={(dirty) => update(tab.id, { dirty })}
              />
            ) : entry.documentKind === 'runner' ? (
              <RunnerPane
                key={entry.root + '|' + entry.path}
                root={entry.root}
                path={entry.path}
                sources={sources}
                active={active}
              />
            ) : entry.documentKind === 'mock' ? (
              <MockPane
                root={entry.root}
                name={entry.name}
                active={active}
                sources={sources}
                onDirty={(dirty) => update(tab.id, { dirty })}
                onStatus={(text) => update(tab.id, { method: text })}
                makeRequest={(document) => draft(document, entry.root)}
              />
            ) : entry.method === 'TCP' ? (
              <TcpPane
                {...sources}
                key={entry.root + '|' + entry.path}
                root={entry.root}
                path={entry.path}
                active={active}
                onDirtyChange={(dirty) => update(tab.id, { dirty })}
              />
            ) : entry.documentKind === 'variables' ? (
              <VariablePane
                profiles={sources.profiles}
                key={entry.root + '|' + entry.path}
                root={entry.root}
                path={entry.path}
                active={active}
                onDirtyChange={(dirty) => update(tab.id, { dirty })}
              />
            ) : (
              <ApiPane
                {...sources}
                onMeasure={(doc, inherited) => openMeasurement(measurementSeed(doc, inherited))}
                tabKey={tabKey(tab)}
                create={
                  entry.initial && {
                    initial: entry.initial,
                    saveAs: (document, folder) =>
                      folder
                        ? storeRequest(folder, document)
                        : new Promise((finish) =>
                            setSaveAs({ root: entry.root, document, finish }),
                          ),
                    saved: (location) =>
                      setEntries((old) =>
                        old.map((e) =>
                          e.id === tab.id
                            ? { ...e, ...location, initial: undefined, dirty: false }
                            : e,
                        ),
                      ),
                  }
                }
                root={entry.root}
                path={entry.path}
                active={active}
                onEditEnvironment={
                  entry.root
                    ? () =>
                        open({
                          root: entry.root,
                          path: '',
                          method: null,
                          name: tr('api.vars.environments'),
                          documentKind: 'variables',
                        })
                    : undefined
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
    dialog: saveAs ? (
      <Suspense fallback={null}>
        <SaveDraftDialog
          initialRoot={saveAs.root}
          document={saveAs.document}
          finish={(location) => {
            saveAs.finish(location);
            setSaveAs(null);
          }}
        />
      </Suspense>
    ) : (
      confirm && (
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
      )
    ),
  };
}

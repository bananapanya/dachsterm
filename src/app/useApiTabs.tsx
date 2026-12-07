import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useApiDiscard } from './useApiDiscard';
import { tr } from '../lib/i18n';
import { ApiTabHeader } from './ApiTabHeader';
import { focusSelectedTab } from './WorkspaceGrid';
import type { Workspace } from './useWorkspaceLayout';
import { tabKey, type TabRef } from './workspaceLayout';
import { collectionTabItem, type ApiRequestLocation } from '../features/api/collections/model';

import type { HandoffOf } from '../lib/handoff';
import type { Profile } from '../lib/ipc';
import type { VaultReady } from '../lib/useSource';
import type { RequestData } from '../features/api/request/model';
import { blankRequest, isBlankDraft } from '../features/api/request/draft';
import { useSaveRequestAs } from './useSaveRequestAs';
import { restoreMocks } from '../features/api/mock/restore';
import type { MeasurementSeed } from '../features/api/load/measurementSeed';
const LoadPane = lazy(() => import('../features/api/load/LoadPane'));
const ServerMeasurement = lazy(() => import('../features/api/load/ServerMeasurement'));
const RunnerPane = lazy(() => import('../features/api/runner/RunnerPane'));
const MockPane = lazy(() => import('./ApiMockWorkspacePane'));
const VariablePane = lazy(() => import('../features/api/variables/VariablePane'));
const TcpPane = lazy(() => import('../features/api/tcp/TcpPane'));
const ApiPane = lazy(() => import('./ApiWorkspacePane'));
type ApiTab = Extract<TabRef, { kind: 'api' }>;
type Entry = ApiRequestLocation & {
  id: string;
  dirty: boolean;
  initial?: RequestData;
  measurement?: MeasurementSeed;
  sourceTab?: string;
  sourceLocation?: ApiRequestLocation;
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
  const [tabActivation, setTabActivation] = useState(0);
  const saving = useSaveRequestAs();
  const [sidebarTask, setSidebarTask] = useState<{ action: 'find' | 'import' } | null>(null);
  const { setConfirm, dialog: discardDialog } = useApiDiscard();
  const hasUnsaved = entries.some((e) => e.dirty);
  const find = (key: string) => entries.find((e) => tabKey(ref(e.id)) === key);
  function closeGroup(keys: string[], closeOther?: (key: string) => void) {
    const targets = new Set(keys);
    const apiTabs = entries.filter((entry) => targets.has(tabKey(ref(entry.id))));
    const ids = new Set(apiTabs.map((entry) => entry.id));
    const apply = () => {
      recent.current = recent.current.filter((id) => !ids.has(id));
      setEntries((old) => old.filter((entry) => !ids.has(entry.id)));
      const apiKeys = new Set(apiTabs.map((entry) => tabKey(ref(entry.id))));
      for (const key of keys) {
        if (apiKeys.has(key)) workspace.close(key);
        else closeOther?.(key);
      }
    };
    const dirty = apiTabs.filter((entry) => entry.dirty);
    if (dirty.length)
      setConfirm({
        title: dirty.map((entry) => entry.name).join(', '),
        finish: (discard) => {
          if (discard) apply();
        },
      });
    else apply();
  }
  const close = (key: string) => {
    if (!find(key)) return false;
    closeGroup([key]);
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
  function open(
    location: ApiRequestLocation & Pick<Entry, 'measurement' | 'sourceTab' | 'sourceLocation'>,
    newTab = false,
  ) {
    if (location.initial) {
      const existing =
        !newTab &&
        location.historyId !== undefined &&
        entries.find(
          (entry) => entry.historyId === location.historyId && entry.root === location.root,
        );
      if (existing) {
        workspace.open(ref(existing.id));
        closeDrawer();
      } else draft(location.initial, location.root, false, location);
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
  function draft(
    initial: RequestData,
    root: string,
    keepSidebar = false,
    history?: ApiRequestLocation,
  ) {
    const id = crypto.randomUUID();
    setEntries((old) => [
      ...old,
      {
        root,
        path: history?.path ?? '',
        name: initial.name,
        method: initial.method,
        initial,
        id,
        historyId: history?.historyId,
        historySnapshot: history?.historySnapshot,
        historyEnvironment: history?.historyEnvironment,
        dirty: history?.historyId === undefined && !isBlankDraft(initial),
      },
    ]);
    workspace.open(ref(id));
    if (!keepSidebar) closeDrawer();
  }
  function openMeasurement(
    measurement?: MeasurementSeed,
    sourceTab?: string,
    sourceLocation?: ApiRequestLocation,
  ) {
    open(
      {
        root: '',
        path: '',
        name: sourceLocation
          ? tr('api.load.serverMeasurement') + ' · ' + sourceLocation.name
          : tr('api.load.serverMeasurement'),
        method: null,
        documentKind: 'serverMeasurement',
        measurement,
        sourceTab,
        sourceLocation,
      },
      !!measurement || !!sourceLocation,
    );
  }
  const openFromSidebar = useEffectEvent((location: ApiRequestLocation) =>
    openMeasurement(undefined, undefined, location),
  );
  useEffect(() => {
    const start = (event: Event) =>
      openFromSidebar((event as CustomEvent<ApiRequestLocation>).detail);
    window.addEventListener('dachsterm-api-measure-location', start);
    return () => window.removeEventListener('dachsterm-api-measure-location', start);
  }, []);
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
    activeItem: collectionTabItem(focused),
    tabActivation,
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
    closeGroup,
    open,
    relocate(root: string, path: string, next: string) {
      setEntries((old) =>
        old.map((e) =>
          e.documentKind !== 'mock' &&
          e.documentKind !== 'load' &&
          e.root === root &&
          (e.path === path || e.path.startsWith(path + '/'))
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
      const key = tabKey(tab);
      return (
        entry && (
          <ApiTabHeader
            entry={entry}
            tabKey={key}
            active={active}
            select={() => {
              setTabActivation((n) => n + 1);
              select();
            }}
            close={() => close(key)}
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
              <ServerMeasurement
                initial={entry.measurement}
                initialLocation={entry.sourceLocation}
                onEdit={(location) => {
                  const original = entries.find((e) => e.id === entry.sourceTab);
                  if (original && location === entry.sourceLocation)
                    workspace.open(ref(original.id));
                  else open(location);
                }}
              />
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
                onEditRequest={open}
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
                onMeasure={(seed, document) =>
                  openMeasurement(seed, entry.id, {
                    root: entry.root,
                    path: entry.path,
                    method: document.method,
                    name: entry.name,
                    ...(entry.path ? {} : { initial: document, historyId: entry.historyId }),
                  })
                }
                tabKey={tabKey(tab)}
                saveCopy={(document) => saving.copy(document, entry, open)}
                create={
                  entry.initial && {
                    initial: entry.initial,
                    fromHistory: entry.historyId !== undefined,
                    partialHistory: entry.historyId !== undefined && !entry.historySnapshot,
                    saveAs: (document, folder, choose) =>
                      saving.store(document, entry.root, folder, choose),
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
    dialog: saving.dialog ?? discardDialog,
  };
}

import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import { useFileDrop } from '../../lib/fileDrop';
import { ImportDialog, exportPostman } from './exchange/ImportDialog';
import {
  ContextMenu,
  type MenuItem,
  type MenuPoint,
  type MenuRequest,
} from '../../components/ContextMenu';
import { useTranslation } from '../../lib/i18n';
import { call, errorText } from '../../lib/ipc';
import {
  CollectionDialog,
  itemNameForm,
  type CollectionForm,
} from './collections/CollectionDialog';
import NewCollectionDialog from './collections/NewCollectionDialog';
import { requestActions } from './collections/requestMeasurement';
import { useTreeNavigation } from './collections/useTreeNavigation';
import { SequenceReset } from './variables/SequenceReset';
import { RequestHistory } from './collections/RequestHistory';
import { CollectionToolbar, SidebarActions, SidebarPanel } from './collections/SidebarActions';
import { CollectionTreeView } from './collections/CollectionTreeView';
import { catalogCopyForm, createScenario } from './collections/catalogActions';
import {
  changedItemPath,
  rowKey,
  type ActiveCollectionItem,
  type RelocateApiRequest,
  type ApiRow,
  type OpenApiRequest,
  type TreeAction,
  type TreeItem,
} from './collections/model';
import { useCollections } from './collections/useCollections';
import { useCollectionCatalog } from './mock/MockList';
import { mockFromFolder } from './mock/model';
import './api.css';
import { documentRows, type SidebarRow } from './load/LoadList';
export default function ApiSidebar({
  originAccess,
  openRequest,
  newRequest,
  openServerMeasurement,
  activeItem = null,
  tabActivation = 0,
  relocate,
  task,
  handled,
}: {
  originAccess?: import('./request/useRequestOrigin').OriginAccess;
  openRequest: OpenApiRequest;
  newRequest: () => void;
  openServerMeasurement: () => void;
  activeItem?: ActiveCollectionItem;
  tabActivation?: number;
  relocate?: RelocateApiRequest;
  task?: { action: 'find' | 'import' } | null;
  handled?: () => void;
}) {
  const t = useTranslation();
  const { collections, problem, setProblem, refresh } = useCollections();
  const { expansion, query, setQuery, view, setView, expand, activeKey, revision } =
    useTreeNavigation(activeItem, tabActivation);
  const [importSource, setImportSource] = useState<{
    dropPath?: string;
    mergeRoot?: string;
  } | null>(null);
  const prefix = useId();
  const handle = useEffectEvent((action: 'find' | 'import') => {
    if (action === 'import') setImportSource({});
    else {
      const search = host.current?.querySelector<HTMLInputElement>(
        '[role=tabpanel]:not([hidden]) input[type=search]',
      );
      search?.focus();
      search?.select();
    }
    handled?.();
  });
  useEffect(() => {
    if (!task) return;
    const frame = requestAnimationFrame(() => handle(task.action));
    return () => cancelAnimationFrame(frame);
  }, [task]);
  const host = useRef<HTMLElement>(null);
  useFileDrop(
    host,
    (paths) => {
      if (paths.length === 1) setImportSource({ dropPath: paths[0] });
      else setProblem(t('api.exchange.oneFile'));
    },
    !importSource,
  );
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [sequenceRoot, setSequenceRoot] = useState<string | null>(null);
  const [form, setForm] = useState<CollectionForm | null>(null);
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const catalogs = useCollectionCatalog(collections);
  const rows = useMemo(
    () => documentRows(collections ?? [], catalogs, expansion, query),
    [collections, catalogs, expansion, query],
  );
  const report = (failure: unknown) => setProblem(errorText(failure));

  async function apply(root: string, action: TreeAction, destinationRoot?: string) {
    await call('api_tree_apply', { root, action, destinationRoot });
    if (
      (action.kind === 'move' || action.kind === 'rename') &&
      action.path &&
      (!destinationRoot || destinationRoot === root)
    ) {
      const row = rows.find((r) => r.root === root && r.path === action.path);
      const next = changedItemPath(action, row?.kind === 'collection' ? undefined : row?.kind);
      if (next && next !== action.path) relocate?.(root, action.path, next);
    }
    if (action.kind === 'create' || action.kind === 'createTcp') expand(root, action.parent);
    if (action.kind === 'move') expand(destinationRoot ?? root, action.parent);
    await refresh();
  }
  function opened(path: string) {
    setView('collections');
    setQuery('');
    expand(path, '');
    void refresh();
  }
  async function pick() {
    const root = await call<string | null>('api_collection_pick');
    if (root) opened(await call<string>('api_collection_open', { root }));
  }

  const source = (row: ApiRow) => setForm({ kind: 'source', row });
  async function createCollection() {
    const root = await call<string>('api_collection_new', {
      name: t('api.untitledCollection'),
      uniqueName: true,
    });
    opened(root);
    setEditingKey(rowKey(root, ''));
  }
  function itemMenu(row: SidebarRow, point: MenuPoint) {
    const { root, path, name } = row;
    if (row.document) {
      const copy = catalogCopyForm(root, row.document, openRequest);
      setMenu({ at: point, items: [{ label: t('api.saveAsAction'), run: () => setForm(copy) }] });
      return;
    }
    const items: MenuItem[] = [];
    function create(itemKind: TreeItem['kind'] | 'tcp') {
      const title =
        itemKind === 'request'
          ? 'api.newRequest'
          : itemKind === 'tcp'
            ? 'api.tcp.new'
            : 'api.newFolder';
      async function make() {
        const base = t(title);
        const action: TreeAction =
          itemKind === 'tcp'
            ? { kind: 'createTcp', parent: path, name: base }
            : { kind: 'create', parent: path, itemKind, name: base };
        const name = await call<string>('api_tree_apply', { root, action, uniqueName: true });
        const isFolder = itemKind === 'folder';
        const relative = [path, isFolder ? name : name + '.req.json'].filter(Boolean).join('/');
        setQuery('');
        expand(root, path);
        if (isFolder) setEditingKey(rowKey(root, relative));
        else
          openRequest({ root, path: relative, name, method: itemKind === 'tcp' ? 'TCP' : 'GET' });
        await refresh();
      }
      items.push({ label: t(title), run: () => void make().catch(report) });
    }
    if (row.kind !== 'request' && !row.error) {
      create('request');
      create('tcp');
      create('folder');
      items.push({
        label: t('api.runner.open'),
        separated: true,
        run: () =>
          openRequest({
            root,
            path,
            name: t('api.runner.title', { name }),
            method: null,
            documentKind: 'runner',
          }),
      });
      items.push({
        label: t('api.mock.fromFolder'),
        run: () =>
          void mockFromFolder(row, t('api.untitledMock'))
            .then((name) => {
              setQuery('');
              expand(root, '');
              openRequest({ root, path: name, name, method: 'Mock', documentKind: 'mock' });
            })
            .catch(report),
      });
      items.push({
        label: t(row.kind === 'folder' ? 'api.vars.folder' : 'api.vars.editEnvironment'),
        run: () =>
          openRequest({
            root,
            path,
            method: null,
            name:
              row.kind === 'folder'
                ? t('api.vars.folderTitle', { name })
                : t('api.vars.environments'),
            documentKind: 'variables',
          }),
      });
    }
    items.push(...requestActions(row, openRequest));
    if (row.kind === 'request' || row.error)
      items.push({ label: t('api.source'), run: () => source(row) });
    if (row.kind === 'collection') {
      if (!row.error)
        items.push({ label: t('api.rename'), shortcut: 'F2', run: () => setEditingKey(row.key) });
      if (!row.error)
        items.push({
          label: t('api.load.new'),
          run: () =>
            void createScenario(root)
              .then((name) => {
                setQuery('');
                expand(root, '');
                openRequest({ root, path: name, name, method: 'Load', documentKind: 'load' });
              })
              .catch(report),
        });
      if (!row.error)
        items.push({
          label: t('api.exchange.reimport'),
          separated: true,
          run: () => setImportSource({ mergeRoot: root }),
        });
      if (!row.error)
        items.push({
          label: t('api.exchange.export'),
          run: () => void exportPostman(root).catch(report),
        });
      if (!row.error)
        items.push({ label: t('api.vars.resetSeq'), run: () => setSequenceRoot(root) });
      items.push(
        {
          label: t('api.reveal'),
          separated: true,
          run: () => void call('api_collection_reveal', { root }).catch(report),
        },
        {
          label: t('api.closeCollection'),
          run: () => void call('api_collection_close', { root }).then(refresh).catch(report),
        },
      );
    } else if (!row.error) {
      for (const kind of ['rename', 'duplicate'] as const) {
        const title = kind === 'rename' ? 'api.rename' : 'api.duplicate';
        items.push({
          label: t(title),
          shortcut: kind === 'rename' ? 'F2' : undefined,
          separated: kind === 'rename',
          run: () =>
            kind === 'rename' ? setEditingKey(row.key) : setForm(itemNameForm(row, kind, apply)),
        });
      }
      items.push({
        label: t('common.delete'),
        danger: true,
        separated: true,
        run: () =>
          setForm({ kind: 'delete', row, submit: () => apply(root, { kind: 'delete', path }) }),
      });
    }
    setMenu({ at: point, items });
  }

  return (
    <section ref={host} className="api-sidebar" aria-label={t('api.sidebarViews')}>
      <SidebarActions
        newRequest={newRequest}
        measure={openServerMeasurement}
        view={view}
        choose={setView}
        prefix={prefix}
      />
      {problem && (
        <p role="alert" className="api-problem">
          {problem}
        </p>
      )}
      <SidebarPanel prefix={prefix} name="collections" active={view}>
        <CollectionToolbar
          query={query}
          search={setQuery}
          refresh={() => void refresh()}
          add={(at) =>
            setMenu({
              at,
              items: [
                {
                  label: t('api.createCollection'),
                  run: () => void createCollection().catch(report),
                },
                { label: t('api.createCollectionAt'), run: () => setCreatingCollection(true) },
                { label: t('api.openCollection'), run: () => void pick().catch(report) },
                {
                  label: t('api.exchange.import'),
                  separated: true,
                  run: () => setImportSource({}),
                },
              ],
            })
          }
        />
        {rows.length ? (
          <CollectionTreeView
            activeKey={activeKey}
            revision={revision}
            visible={view === 'collections'}
            rows={rows}
            searching={!!query.trim()}
            editingKey={editingKey}
            rename={(row) => setEditingKey(row.key)}
            finishRename={() => setEditingKey(null)}
            saveName={(row, name) => apply(row.root, { kind: 'rename', path: row.path, name })}
            menu={itemMenu}
            activate={(row, preview) =>
              row.document
                ? openRequest({
                    root: row.root,
                    path: row.name,
                    name: row.name,
                    method: row.method,
                    documentKind: row.document.kind,
                  })
                : row.error
                  ? source(row)
                  : openRequest(row, preview ? 'preview' : 'keep')
            }
            toggle={(row) => {
              expand(row.root, row.path, !row.expanded);
              if (!row.expanded) void refresh();
            }}
            move={(root, destination, action) =>
              void apply(root, action, destination).catch(report)
            }
          />
        ) : (
          !problem && (
            <p className="api-empty" role="status">
              {t(!collections ? 'api.reading' : query.trim() ? 'api.noResults' : 'api.empty')}
            </p>
          )
        )}
        {catalogs
          .filter((c) => c.error && collections?.some((item) => item.root === c.root))
          .map((c) => (
            <p className="api-problem" key={c.root} role="alert">
              {c.error}
            </p>
          ))}
      </SidebarPanel>
      <SidebarPanel prefix={prefix} name="history" active={view}>
        {view === 'history' && (
          <RequestHistory collections={collections ?? []} open={openRequest} />
        )}
      </SidebarPanel>
      {menu && <ContextMenu {...menu} close={() => setMenu(null)} label={t('api.menu')} />}
      {sequenceRoot && <SequenceReset root={sequenceRoot} close={() => setSequenceRoot(null)} />}
      {form && <CollectionDialog form={form} close={() => setForm(null)} />}
      {creatingCollection && (
        <NewCollectionDialog
          cancel={() => setCreatingCollection(false)}
          created={(root) => {
            setCreatingCollection(false);
            opened(root);
          }}
        />
      )}
      {importSource && (
        <ImportDialog
          originAccess={originAccess}
          {...importSource}
          collections={collections ?? []}
          close={() => setImportSource(null)}
          done={opened}
        />
      )}
    </section>
  );
}

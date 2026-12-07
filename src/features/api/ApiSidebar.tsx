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
import { expandFiledFolder, onRequestFiled } from './collections/requestFolder';
import { SequenceReset } from './variables/SequenceReset';
import { RequestHistory } from './collections/RequestHistory';
import {
  CollectionToolbar,
  SidebarActions,
  SidebarPanel,
  type ApiSidebarView,
} from './collections/SidebarActions';
import { CollectionTreeView } from './collections/CollectionTreeView';
import {
  changedItemPath,
  type RelocateApiRequest,
  rowKey,
  type ApiRow,
  type OpenApiRequest,
  type TreeAction,
  type TreeItem,
} from './collections/model';
import { useCollections } from './collections/useCollections';
import { useCollectionCatalog } from './mock/MockList';
import { mockFromFolder } from './mock/model';
import './api.css';
import { documentRows } from './load/LoadList';
import { initial as newLoad, query as loadQuery, savedEvent } from './load/model';
export default function ApiSidebar({
  originAccess,
  openRequest,
  newRequest,
  openServerMeasurement,
  relocate,
  task,
  handled,
}: {
  originAccess?: import('./request/useRequestOrigin').OriginAccess;
  openRequest: OpenApiRequest;
  newRequest: () => void;
  openServerMeasurement: () => void;
  relocate?: RelocateApiRequest;
  task?: { action: 'find' | 'import' } | null;
  handled?: () => void;
}) {
  const t = useTranslation();
  const { collections, problem, setProblem, refresh } = useCollections();
  const [expansion, setExpansion] = useState(new Map<string, boolean>());
  const [query, setQuery] = useState('');
  const [view, setView] = useState<ApiSidebarView>('collections');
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
  const catalogs = useCollectionCatalog(collections);
  const rows = useMemo(
    () => documentRows(collections ?? [], catalogs, expansion, query),
    [collections, catalogs, expansion, query],
  );
  const report = (failure: unknown) => setProblem(errorText(failure));

  function expand(root: string, path: string, opened = true) {
    setExpansion((current) => new Map(current).set(rowKey(root, path), opened));
  }
  async function apply(root: string, action: TreeAction, destinationRoot?: string) {
    await call('api_tree_apply', { root, action, destinationRoot });
    if (
      (action.kind === 'move' || action.kind === 'rename') &&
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
  useEffect(
    () =>
      onRequestFiled((folder) => {
        setView('collections');
        setQuery('');
        setExpansion((current) => expandFiledFolder(current, folder));
      }),
    [],
  );
  async function pick() {
    const root = await call<string | null>('api_collection_pick');
    if (root) opened(await call<string>('api_collection_open', { root }));
  }

  const source = (row: ApiRow) => setForm({ kind: 'source', row });
  function itemMenu(row: ApiRow, point: MenuPoint) {
    const { root, path, name } = row;
    const items: MenuItem[] = [];
    function create(itemKind: TreeItem['kind']) {
      const title = itemKind === 'request' ? 'api.newRequest' : 'api.newFolder';
      items.push({
        label: t(title),
        run: () =>
          setForm({
            kind: 'name',
            title,
            action: 'api.create',
            initial: '',
            description: name,
            submit: (value) => apply(root, { kind: 'create', parent: path, itemKind, name: value }),
          }),
      });
    }
    if (row.kind !== 'request' && !row.error) {
      create('request');
      items.push({
        label: t('api.tcp.new'),
        run: () =>
          setForm({
            kind: 'name',
            title: 'api.tcp.new',
            action: 'api.create',
            initial: '',
            submit: async (value) => {
              await apply(root, { kind: 'createTcp', parent: path, name: value });
              openRequest({
                root,
                path: [path, value + '.req.json'].filter(Boolean).join('/'),
                name: value,
                method: 'TCP',
              });
            },
          }),
      });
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
          setForm({
            kind: 'name',
            title: 'api.mock.fromFolder',
            action: 'api.create',
            initial: name,
            submit: async (mockName) => {
              await mockFromFolder(row, mockName);
              openRequest({
                root,
                path: mockName,
                name: mockName,
                method: 'Mock',
                documentKind: 'mock',
              });
            },
          }),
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
        items.push({
          label: t('api.load.new'),
          run: () =>
            setForm({
              kind: 'name',
              title: 'api.load.new',
              action: 'api.create',
              initial: '',
              submit: async (name) => {
                await loadQuery(root, 'save', { name, document: newLoad() });
                window.dispatchEvent(new Event(savedEvent));
                openRequest({ root, path: name, name, method: 'Load', documentKind: 'load' });
              },
            }),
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
          run: () => setForm(itemNameForm(row, kind, apply)),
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
        importFile={() => setImportSource({})}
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
                { label: t('api.createCollection'), run: () => setCreatingCollection(true) },
                { label: t('api.openCollection'), run: () => void pick().catch(report) },
              ],
            })
          }
        />
        {rows.length ? (
          <CollectionTreeView
            rows={rows}
            searching={!!query.trim()}
            rename={(row) => setForm(itemNameForm(row, 'rename', apply))}
            menu={itemMenu}
            activate={(row) =>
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
                  : openRequest(row)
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

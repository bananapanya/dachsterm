import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useFileDrop } from '../../lib/fileDrop';
import { ImportDialog, exportPostman } from './exchange/ImportDialog';
import {
  anchorBelow,
  ContextMenu,
  type MenuItem,
  type MenuPoint,
  type MenuRequest,
} from '../../components/ContextMenu';
import { Icon } from '../../components/Icon';
import { useTranslation } from '../../lib/i18n';
import { call, errorText } from '../../lib/ipc';
import { CollectionDialog, type CollectionForm } from './collections/CollectionDialog';
import { SequenceReset } from './variables/SequenceReset';
import { RequestHistory } from './collections/RequestHistory';
import { CollectionTreeView } from './collections/CollectionTreeView';
import {
  folderName,
  changedItemPath,
  type RelocateApiRequest,
  rowKey,
  visibleRows,
  type ApiRow,
  type OpenApiRequest,
  type TreeAction,
  type TreeItem,
} from './collections/model';
import { useCollections } from './collections/useCollections';
import { MockList } from './mock/MockList';
import { mockFromFolder } from './mock/model';
import './api.css';

import { LoadList } from './load/LoadList';
import { initial as newLoad, query as loadQuery, savedEvent } from './load/model';
export default function ApiSidebar({
  originAccess,
  openRequest,
  relocate,
  task,
  handled,
}: {
  originAccess?: import('./request/useRequestOrigin').OriginAccess;
  openRequest: OpenApiRequest;
  relocate?: RelocateApiRequest;
  task?: { action: 'find' | 'import' } | null;
  handled?: () => void;
}) {
  const t = useTranslation();
  const { collections, problem, setProblem, refresh } = useCollections();
  const [expansion, setExpansion] = useState(new Map<string, boolean>());
  const [query, setQuery] = useState('');
  const [importSource, setImportSource] = useState<{
    dropPath?: string;
    mergeRoot?: string;
  } | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const handle = useEffectEvent((action: 'find' | 'import') => {
    if (action === 'import') setImportSource({});
    else {
      search.current?.focus();
      search.current?.select();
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
  const rows = useMemo(
    () => visibleRows(collections ?? [], expansion, query),
    [collections, expansion, query],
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
  async function pick(create: boolean) {
    const root = await call<string | null>('api_collection_pick');
    if (!root) return;
    const opened = async (path: string) => {
      setQuery('');
      expand(path, '');
      await refresh();
    };
    if (create)
      setForm({
        kind: 'name',
        title: 'api.createCollection',
        action: 'api.create',
        initial: folderName(root),
        description: root,
        submit: async (name) => opened(await call<string>('api_collection_create', { root, name })),
      });
    else await opened(await call<string>('api_collection_open', { root }));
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
    if (row.kind === 'request' && !row.error)
      items.push(
        { label: t('api.openRequest'), run: () => openRequest(row) },
        { label: t('api.openNewTab'), run: () => openRequest(row, true) },
      );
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
          run: () =>
            setForm({
              kind: 'name',
              title,
              action: title,
              initial: kind === 'rename' ? name : t('api.copyName', { name }),
              submit: (value) => apply(root, { kind, path, name: value }),
            }),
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
    <section ref={host} className="api-sidebar" aria-label={t('api.collections')}>
      <header className="api-toolbar">
        <strong>{t('api.collections')}</strong>
        <button
          type="button"
          aria-haspopup="menu"
          title={t('api.addCollection')}
          aria-label={t('api.addCollection')}
          onClick={(event) =>
            setMenu({
              at: anchorBelow(event.currentTarget),
              items: [
                { label: t('api.createCollection'), run: () => void pick(true).catch(report) },
                { label: t('api.openCollection'), run: () => void pick(false).catch(report) },
                { label: t('api.exchange.import'), run: () => setImportSource({}) },
              ],
            })
          }
        >
          <Icon name="plus" size={16} />
        </button>
        <button
          type="button"
          title={t('common.refresh')}
          aria-label={t('common.refresh')}
          onClick={() => void refresh()}
        >
          <Icon name="refresh" size={15} />
        </button>
      </header>
      <label className="api-search">
        <Icon name="search" size={14} />
        <input
          ref={search}
          type="search"
          aria-label={t('api.search')}
          placeholder={t('api.search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {problem && (
        <p role="alert" className="api-problem">
          {problem}
        </p>
      )}
      {rows.length ? (
        <CollectionTreeView
          rows={rows}
          searching={!!query.trim()}
          menu={itemMenu}
          activate={(row) => (row.error ? source(row) : openRequest(row))}
          toggle={(row) => {
            expand(row.root, row.path, !row.expanded);
            if (!row.expanded) void refresh();
          }}
          move={(root, destination, action) => void apply(root, action, destination).catch(report)}
        />
      ) : (
        !problem && (
          <p className="api-empty" role="status">
            {t(!collections ? 'api.reading' : query.trim() ? 'api.noResults' : 'api.empty')}
          </p>
        )
      )}
      {collections
        ?.filter((c) => c.tree)
        .map((c) => (
          <div key={c.root}>
            <MockList root={c.root} open={openRequest} />
            <LoadList root={c.root} open={openRequest} />
          </div>
        ))}
      {!!collections?.length && <RequestHistory collections={collections} open={openRequest} />}
      {menu && <ContextMenu {...menu} close={() => setMenu(null)} label={t('api.menu')} />}
      {sequenceRoot && <SequenceReset root={sequenceRoot} close={() => setSequenceRoot(null)} />}
      {form && <CollectionDialog form={form} close={() => setForm(null)} />}
      {importSource && (
        <ImportDialog
          originAccess={originAccess}
          {...importSource}
          collections={collections ?? []}
          close={() => setImportSource(null)}
          done={(root) => {
            expand(root, '');
            setQuery('');
            void refresh();
          }}
        />
      )}
    </section>
  );
}

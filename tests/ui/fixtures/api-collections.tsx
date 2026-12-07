import React from 'react';
import { createRoot } from 'react-dom/client';
import { pendingPreviewResponse, previewSnapshot } from './api-preview-data';
import type { CollectionTree } from '../../../src/features/api/collections/model';
import type { RequestData } from '../../../src/features/api/request/model';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

const root = '/work/주문';
const shippingRoot = '/work/배송';
const options = new URLSearchParams(location.search);
let historyError = options.has('historyError');
let lastFolder = root;
const picked: string[] = [];
Object.defineProperty(window, 'pickedCollectionFolders', { value: picked });
const collections = new Map<string, CollectionTree>();
const opened = new Set<string>();
const malformed = '{unfinished';
const saved: { parent: string; document: RequestData }[] = [];
Object.defineProperty(window, 'savedApiRequests', { value: saved });
const exchangeCalls: { command: string; args: unknown }[] = [];
Object.defineProperty(window, 'apiExchangeCalls', { value: exchangeCalls });
const history = [
  {
    id: 2,
    method: 'POST',
    path: '',
    origin: 'local',
    url: 'https://example.test/order?key=***',
    elapsedMs: 10,
    status: 201,
    timestamp: Date.now(),
  },
  {
    id: 1,
    method: 'GET',
    path: '',
    origin: 'local',
    url: 'https://example.test/status',
    elapsedMs: 3,
    status: 204,
    timestamp: Date.now() - 3 * 86400000,
  },
];
if (new URLSearchParams(location.search).has('tree')) {
  opened.add(root);
  collections.set(root, {
    id: 'fixture',
    name: '주문',
    items: [
      {
        path: 'billing',
        name: 'Billing',
        kind: 'folder',
        seq: 1,
        method: null,
        error: null,
        children: [
          {
            path: 'billing/invoice.req.json',
            name: 'Invoice',
            kind: 'request',
            seq: 1,
            method: 'GET',
            error: null,
            children: [],
          },
        ],
      },
      {
        path: 'broken.req.json',
        name: 'broken.req.json',
        kind: 'request',
        seq: 2,
        method: null,
        error: 'JSON 구문 오류',
        children: [],
      },
    ],
  });
}
if (options.has('loadSequence')) {
  collections.get(root)!.items.push({
    path: 'receipt.req.json',
    name: 'Receipt',
    kind: 'request',
    seq: 3,
    method: 'GET',
    error: null,
    children: [],
  });
}
if (options.has('tabTree')) {
  opened.add(shippingRoot);
  collections.set(shippingRoot, {
    id: 'shipping',
    name: '배송',
    items: [
      ...Array.from({ length: 32 }, (_, i) => ({
        path: 'status-' + i + '.req.json',
        name: '상태 ' + i,
        kind: 'request' as const,
        seq: i + 1,
        method: 'GET',
        error: null,
        children: [],
      })),
      {
        path: 'billing',
        name: '출고',
        kind: 'folder',
        seq: 33,
        method: null,
        error: null,
        children: [
          {
            path: 'billing/invoice.req.json',
            name: 'Dispatch',
            kind: 'request',
            seq: 1,
            method: 'POST',
            error: null,
            children: [],
          },
        ],
      },
    ],
  });
}
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  value: { unregisterListener: () => {} },
});
Object.defineProperty(window, 'isTauri', { value: true });
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback: () => 0,
    async invoke(
      command: string,
      args: {
        root: string;
        name: string;
        path?: string;
        uniqueName?: boolean;
        action?: { kind: string; name: string; path: string };
        parent?: string;
        purpose?: string;
        query?: { action: string };
        document: RequestData;
        request: RequestData;
        id: number;
      },
    ) {
      switch (command) {
        case 'sessions':
          return { profiles: [], groups: [] };
        case 'local_targets':
          return { targets: [], warning: null };
        case 'plugin:window|is_maximized':
        case 'plugin:window|is_fullscreen':
          return false;
        case 'plugin:event|listen':
          return 1;
        case 'plugin:event|unlisten':
          return;
        case 'api_collection_pick':
          picked.push(args?.purpose ?? 'open');
          return args?.purpose === 'parent' ? '/team' : lastFolder;
        case 'api_collection_new': {
          const parent = args.parent ?? '/managed';
          let name = args.name;
          for (let i = 2; args.uniqueName && collections.has(parent + '/' + name); i++)
            name = args.name + ' (' + i + ')';
          lastFolder = parent + '/' + name;
          if (collections.has(lastFolder)) throw new Error('Already exists');
          collections.set(lastFolder, { id: 'fixture', name, items: [] });
          opened.add(lastFolder);
          return lastFolder;
        }
        case 'api_collection_open':
          if (!collections.has(args.root)) throw new Error('No collection');
          opened.add(args.root);
          return args.root;
        case 'api_collection_close':
          opened.delete(args.root);
          return;
        case 'api_mock_list':
          if (args.root === root && options.has('tabCatalog'))
            return [{ name: 'Invoice', live: null }];
          return options.has('mock') ? [{ name: '주문 응답 서버', live: null }] : [];
        case 'api_mock_read':
          return {
            revision: '1',
            document: {
              format: 1,
              protocol: 'http',
              bind: '127.0.0.1',
              port: 0,
              routes: [
                ['GET', '/orders', 200],
                ['POST', '/orders', 201],
                ['GET', '/orders/:id', 200],
              ].map(([method, path, status]) => ({
                method,
                path,
                rules: [
                  {
                    responses: [
                      {
                        status,
                        body: '{"orderId":17,"state":"ready"}',
                        headers: { 'Content-Type': 'application/json' },
                      },
                    ],
                  },
                ],
              })),
            },
          };
        case 'api_mock_status':
          if (options.has('mockTraffic'))
            return {
              origin: 'local',
              port: 8123,
              remotePort: null,
              count: 1,
              log: [
                {
                  method: 'GET',
                  path: '/orders/17',
                  route: 2,
                  rule: 0,
                  status: 200,
                  elapsedMs: 4,
                  time: '2026-12-07T01:00:00Z',
                  upstream: false,
                  requestHeaders: { Accept: 'application/json' },
                  requestBody: '',
                  responseBody: '{"orderId":17,"state":"ready"}',
                },
              ],
            };
          return null;
        case 'api_load_catalog':
          if (args.root === root && options.has('tabCatalog')) {
            if (args.query?.action === 'list') return ['Invoice'];
            if (args.query?.action === 'history') return { items: [], baseline: null };
            if (args.query?.action === 'read') {
              const { initial } = await import('../../../src/features/api/load/model');
              return { revision: '1', document: initial() };
            }
          }
          return [];
        case 'api_exchange_read':
          exchangeCalls.push({ command, args });
          return { name: 'inventory.yaml', text: 'openapi: 3.1.0' };
        case 'api_exchange_reimport':
          exchangeCalls.push({ command, args });
          return {
            revision: 'r1',
            changes: Array.from({ length: 24 }, (_, i) => ({
              kind: i % 3 === 0 ? 'add' : i % 3 === 1 ? 'update' : 'missing',
              path: 'inventory/operation-' + (i + 1) + '.req.json',
            })),
            issues: [],
          };
        case 'api_history':
          if (historyError && !args.root) {
            historyError = false;
            throw '이력을 읽을 수 없습니다.';
          }
          if (options.has('picker') && args.root === root)
            return [
              {
                ...history[1],
                id: 3,
                path: 'billing/invoice.req.json',
                url: 'https://example.test/invoice',
              },
            ];
          return !args.root && new URLSearchParams(location.search).has('history') ? history : [];
        case 'api_history_delete': {
          const index = history.findIndex((entry) => entry.id === args.id);
          if (!args.root && index >= 0) history.splice(index, 1);
          return;
        }
        case 'api_request_create': {
          const tree = collections.get(args.root)!;
          const parent = args.parent ?? '';
          const children = parent
            ? tree.items.find((item) => item.path === parent)!.children
            : tree.items;
          const path = [parent, args.name + '.req.json'].filter(Boolean).join('/');
          children.push({
            name: args.name,
            path,
            kind: 'request',
            method: args.document.method,
            seq: children.length + 1,
            children: [],
            error: null,
          });
          saved.push({ parent, document: args.document });
          return path;
        }
        case 'api_collection_list':
          return [...opened];
        case 'api_tree':
          return collections.get(args.root);
        case 'api_tree_apply':
          if (args.action?.kind === 'rename' && args.action.path === '') {
            const collection = collections.get(args.root)!;
            collections.set(args.root, { ...collection, name: args.action.name });
            return;
          }
          throw new Error('Unsupported tree action in fixture');
        case 'api_request_read':
          if (options.has('previewTabs') && args.root === shippingRoot) {
            const snapshot = previewSnapshot(args.path);
            if (snapshot) return snapshot;
          }
          if (args.root === shippingRoot)
            return {
              document: { name: 'Dispatch', method: 'POST', url: 'https://example.test/dispatch' },
              revision: '1',
              inheritedHeaders: [],
              inheritedAuth: null,
            };
          return {
            document: args.root
              ? {
                  name: 'Invoice',
                  method: 'GET',
                  url: 'https://example.test/invoice',
                  headers: [{ name: 'Accept', value: 'application/json' }],
                }
              : { name: '', method: 'GET', url: '' },
            revision: '1',
            inheritedHeaders: [],
            inheritedAuth: null,
          };
        case 'api_variable_state':
          if (String(args.path ?? '').endsWith('.req.json'))
            throw new Error('Expected a folder path');
          return {
            environments: [],
            globals: [],
            collection: [],
            folder: [],
            collectionOrigin: '',
            collectionVerifyTls: true,
            revision: '1',
          };
        case 'api_send':
          if (!options.has('previewTabs')) throw new Error(command);
          exchangeCalls.push({ command, args });
          return pendingPreviewResponse(args.request);
        case 'api_server_measure':
          exchangeCalls.push({ command, args });
          return;
        case 'api_item_read':
          return malformed;
        default:
          throw new Error(command);
      }
    },
  },
});
const { default: ApiSidebar } = await import('../../../src/features/api/ApiSidebar');
const Workspace = new URLSearchParams(location.search).has('workspace')
  ? (await import('../../../src/app/App')).App
  : null;
const Picker = options.has('picker')
  ? (await import('../../../src/features/api/load/MeasurementSourcePicker')).MeasurementSourcePicker
  : null;
if (options.has('liveHistory')) {
  const { rememberReplay } = await import('../../../src/features/api/collections/historyReplay');
  rememberReplay(
    '',
    '',
    2,
    {
      name: 'Sample order',
      method: 'POST',
      url: options.has('fileLive')
        ? 'https://example.test/order?token=fixture-value&limit=5'
        : 'https://example.test/order',
      headers: options.has('fileLive') ? [{ name: 'X-Client', value: 'desktop' }] : [],
      body: { type: 'json', text: '{"quantity":2}' },
    },
    null,
  );
}
function PickerFixture() {
  const [picked, select] = React.useState<
    import('../../../src/features/api/collections/model').ApiRequestLocation | null
  >(null);
  return (
    Picker && (
      <div style={{ width: 'min(100%, 272px)', padding: 8 }}>
        <Picker
          root={options.has('scope') ? root : undefined}
          disabled={options.has('disabled')}
          onSelect={select}
        />
        <output data-testid="picked-source">{picked ? JSON.stringify(picked) : ''}</output>
      </div>
    )
  );
}
applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(
  Picker ? (
    <PickerFixture />
  ) : Workspace ? (
    <Workspace />
  ) : (
    <div className="workspace-sidebar" style={{ width: 240, height: 480, display: 'flex' }}>
      <ApiSidebar openRequest={() => {}} newRequest={() => {}} openServerMeasurement={() => {}} />
    </div>
  ),
);

import React from 'react';
import { createRoot } from 'react-dom/client';
import type { CollectionTree } from '../../../src/features/api/collections/model';
import type { RequestData } from '../../../src/features/api/request/model';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

const root = '/work/주문';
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
        parent?: string;
        purpose?: string;
        document: RequestData;
        id: number;
      },
    ) {
      switch (command) {
        case 'plugin:event|listen':
          return 1;
        case 'plugin:event|unlisten':
          return;
        case 'api_collection_pick':
          picked.push(args?.purpose ?? 'open');
          return args?.purpose === 'parent' ? '/team' : lastFolder;
        case 'api_collection_new': {
          lastFolder = (args.parent ?? '/managed') + '/' + args.name;
          if (collections.has(lastFolder)) throw new Error('Already exists');
          collections.set(lastFolder, { id: 'fixture', name: args.name, items: [] });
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
        case 'api_load_catalog':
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
        case 'api_item_read':
          return malformed;
        default:
          throw new Error(command);
      }
    },
  },
});
const { default: ApiSidebar } = await import('../../../src/features/api/ApiSidebar');
applyTheme(getCurrentTheme());
createRoot(document.getElementById('root')!).render(
  <div className="workspace-sidebar" style={{ width: 240, height: 480, display: 'flex' }}>
    <ApiSidebar openRequest={() => {}} newRequest={() => {}} openServerMeasurement={() => {}} />
  </div>,
);

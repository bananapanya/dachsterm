import React from 'react';
import { createRoot } from 'react-dom/client';
import type { CollectionTree } from '../../../src/features/api/collections/model';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import '../../../src/app/styles.css';
import '../../../src/app/workspace.css';

const root = '/work/주문';
const collections = new Map<string, CollectionTree>();
const opened = new Set<string>();
const malformed = '{unfinished';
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
    async invoke(command: string, args: { root: string; name: string }) {
      switch (command) {
        case 'plugin:event|listen':
          return 1;
        case 'plugin:event|unlisten':
          return;
        case 'api_collection_pick':
          return root;
        case 'api_collection_create':
          collections.set(args.root, { id: 'fixture', name: args.name, items: [] });
          opened.add(args.root);
          return args.root;
        case 'api_collection_open':
          if (!collections.has(args.root)) throw new Error('No collection');
          opened.add(args.root);
          return args.root;
        case 'api_collection_close':
          opened.delete(args.root);
          return;
        case 'api_mock_list':
          return [];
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
    <ApiSidebar openRequest={() => {}} />
  </div>,
);

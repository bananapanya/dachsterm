import { call } from '../../../lib/ipc';
import type { ApiRow, CollectionTree, TreeItem } from '../collections/model';
import type { Snapshot } from '../request/model';

export type Condition = { field: string; op: string; value: string };
export type Reply = {
  status: number;
  body: string;
  headers?: Record<string, string>;
  delayMs?: number;
  maxDelayMs?: number;
  errorPercent?: number;
  errorMode?: string;
  file?: string;
};
export type Rule = {
  conditions?: Condition[];
  any?: boolean;
  responses: Reply[];
  repeatLast?: boolean;
  store?: Record<string, string>;
  remove?: string[];
};
export type Route = {
  method: string;
  path: string;
  soapOperation?: string;
  soapAction?: string;
  soapBody?: string;
  rules: Rule[];
};
export type Spec = {
  format: 1;
  protocol: 'http' | 'https';
  bind: string;
  port: number;
  upstream?: string;
  certificate?: string;
  privateKey?: string;
  routes: Route[];
};
export type MockSnapshot = { document: Spec; revision: string };
export type Traffic = {
  origin: string;
  port: number;
  remotePort: number | null;
  count: number;
  log: MockEvent[];
};
export type MockEvent = {
  method: string;
  path: string;
  route: number | null;
  rule: number | null;
  status: number;
  elapsedMs: number;
  time: string;
  upstream: boolean;
  requestHeaders: Record<string, string>;
  requestBody: string;
  responseBody: string;
};
export const mockChanged = 'dachsterm.api.mocks';
export const newRoute = (method = 'GET', path = '/'): Route => ({
  method,
  path,
  rules: [
    { responses: [{ status: 200, body: '{}', headers: { 'content-type': 'application/json' } }] },
  ],
});
export function requestPattern(url: string) {
  const address = url
    .replace(/^\{\{[^{}]+\}\}/, '')
    .split(/[?#]/)[0]
    .replace(/^https?:\/\/[^/]+/i, '');
  return (address.startsWith('/') ? address : '/' + address).replace(/\{([^{}]+)\}/g, ':$1');
}
export async function mockFromFolder(row: ApiRow, name: string) {
  const tree = await call<CollectionTree>('api_tree', { root: row.root });
  const files: TreeItem[] = [];
  function visit(items: TreeItem[]) {
    for (const item of items) {
      if (item.error) continue;
      if (item.kind === 'folder') visit(item.children);
      else if (!row.path || item.path.startsWith(row.path + '/')) files.push(item);
    }
  }
  visit(tree.items);
  const routes: Route[] = [];
  for (const item of files) {
    const { document } = await call<Snapshot>('api_request_read', {
      root: row.root,
      path: item.path,
    });
    const route = newRoute(document.method, requestPattern(document.url));
    if (document.soap) {
      route.soapAction = document.soap.action;
      if (document.body?.text) {
        const root = new DOMParser().parseFromString(
          document.body.text,
          'application/xml',
        ).documentElement;
        if (root.localName === 'Envelope')
          route.soapBody = Array.from(root.children).find(
            (n) => n.localName === 'Body' && n.namespaceURI === root.namespaceURI,
          )?.firstElementChild?.localName;
      }
      route.soapOperation = document.soap.operation || route.soapBody || route.soapAction;
    }
    const examples = (document.examples ?? []).flatMap((x) =>
      'status' in x &&
      typeof x.status === 'number' &&
      x.status >= 200 &&
      x.status <= 599 &&
      'body' in x &&
      typeof x.body === 'string'
        ? [{ status: x.status, body: x.body }]
        : [],
    );
    if (examples.length)
      route.rules[0].responses = examples.map((reply) =>
        document.soap
          ? {
              ...reply,
              headers: {
                'content-type':
                  document.soap.version === '1.1' ? 'text/xml' : 'application/soap+xml',
              },
            }
          : reply,
      );
    routes.push(route);
  }
  const document: Spec = {
    format: 1,
    protocol: 'http',
    bind: '127.0.0.1',
    port: 0,
    routes: routes.length ? routes : [newRoute()],
  };
  const saved = await call<{ name: string }>('api_mock_save', {
    root: row.root,
    name,
    document,
    uniqueName: true,
  });
  window.dispatchEvent(new Event(mockChanged));
  return saved.name;
}

import { call } from '../../../lib/ipc';
import type { ApiRow, CollectionTree, TreeItem } from '../collections/model';
import type { RequestData, Snapshot } from '../request/model';
import { selectedEnvironment, type VariableState } from '../variables/state';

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
  soapVersion?: '1.1' | '1.2';
  soapNamespace?: string;
  soapActionRequired?: boolean;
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
export const jsonReply = (): Reply => ({
  status: 200,
  body: '{}',
  headers: { 'content-type': 'application/json' },
});
export const newRoute = (method = 'GET', path = '/'): Route => ({
  method,
  path,
  rules: [{ responses: [jsonReply()] }],
});
export function requestPattern(url: string) {
  const address = url
    .replace(/^\{\{[^{}]+\}\}/, '')
    .split(/[?#]/)[0]
    .replace(/^https?:\/\/[^/]+/i, '');
  return (address.startsWith('/') ? address : '/' + address).replace(/\{([^{}]+)\}/g, ':$1');
}
export function routeFromRequest(document: RequestData): Route {
  const route = newRoute(document.method, requestPattern(document.url));
  const soap = document.soap;
  if (soap) {
    route.soapAction = soap.action;
    route.soapActionRequired = 'actionRequired' in soap && soap.actionRequired === true;
    route.soapVersion = soap.version;
    const envelope = new DOMParser().parseFromString(
      document.body?.text ?? '',
      'application/xml',
    ).documentElement;
    const operation = Array.from(envelope.children).find(
      (node) => node.localName === 'Body' && node.namespaceURI === envelope.namespaceURI,
    )?.firstElementChild;
    if (envelope.localName === 'Envelope' && operation) {
      route.soapBody = operation.localName;
      route.soapNamespace = operation.namespaceURI ?? '';
    }
    route.soapOperation = soap.operation || route.soapBody || soap.action;
  }
  const responses: Reply[] = [];
  for (const example of document.examples ?? []) {
    if (
      !('status' in example) ||
      typeof example.status !== 'number' ||
      example.status < 200 ||
      example.status > 599 ||
      !('body' in example) ||
      typeof example.body !== 'string'
    )
      continue;
    const contentType =
      'contentType' in example && typeof example.contentType === 'string'
        ? example.contentType
        : soap
          ? soap.version === '1.1'
            ? 'text/xml'
            : 'application/soap+xml'
          : '';
    responses.push({
      status: example.status,
      body: example.body,
      ...(contentType ? { headers: { 'content-type': contentType } } : {}),
    });
  }
  if (responses.length) route.rules[0].responses = responses;
  return route;
}

export async function mockFromFolder(row: ApiRow, name: string) {
  const tree = await call<CollectionTree>('api_tree', { root: row.root });
  const files: TreeItem[] = [];
  function visit(items: TreeItem[]) {
    for (const item of items) {
      if (item.error || item.method === 'TCP') continue;
      if (item.kind === 'folder') visit(item.children);
      else if (!row.path || item.path.startsWith(row.path + '/')) files.push(item);
    }
  }
  visit(tree.items);
  const routes: Route[] = [];
  let environmentBase: string | undefined;
  for (const item of files) {
    const { document } = await call<Snapshot>('api_request_read', {
      root: row.root,
      path: item.path,
    });
    if (
      document.url.startsWith('{{baseUrl}}') &&
      'specKind' in document &&
      document.specKind === 'openapi'
    ) {
      const override = document.variables?.find((v) => v.name === 'baseUrl')?.value;
      if (override === undefined && environmentBase === undefined) {
        const { environments } = await call<VariableState>('api_variable_state', {
          root: row.root,
          path: row.path,
        });
        const env =
          environments.find((e) => e.name === selectedEnvironment(row.root)) ?? environments[0];
        environmentBase =
          env?.variables.find((v) => v.name === 'baseUrl' && !v.secret)?.value ?? '';
      }
      routes.push(
        routeFromRequest({
          ...document,
          url:
            (override ?? environmentBase ?? '').replace(/\/$/, '') +
            document.url.slice('{{baseUrl}}'.length),
        }),
      );
    } else {
      routes.push(routeFromRequest(document));
    }
  }
  return createMock(row.root, name, routes);
}

export async function createMock(root: string, name: string, routes: Route[] = []) {
  const document: Spec = {
    format: 1,
    protocol: 'http',
    bind: '127.0.0.1',
    port: 0,
    routes: routes.length ? routes : [newRoute()],
  };
  const saved = await call<{ name: string }>('api_mock_save', {
    root,
    name,
    document,
    uniqueName: true,
  });
  window.dispatchEvent(new Event(mockChanged));
  return saved.name;
}

import { tr } from '../../../lib/i18n';
import { effectiveAuth } from './credentials';
export { effectiveAuth, authScope, publicExample, publicXml, privateField } from './credentials';
import { UserError } from '../../../lib/ipc';

import { validTcp, type Config as TcpConfig } from '../tcp/model';

export type Soap = {
  version: '1.1' | '1.2';
  action: string;
  operation?: string;
  headers?: string;
  security?: 'none' | 'text' | 'digest';
  username?: string;
  passwordVariable?: string;
  timestamp?: boolean;
};
export type Row = {
  name: string;
  value: string;
  description?: string;
  enabled?: boolean;
  file?: string;
};
export type Auth = {
  type: 'inherit' | 'none' | 'basic' | 'bearer' | 'apiKey' | 'digest' | 'oauth2';
  grant?: 'clientCredentials' | 'password';
  tokenUrl?: string;
  clientId?: string;
  scope?: string;
  resourcePassword?: string;
  username?: string;
  secret?: string;
  token?: string;
  password?: string;
  value?: string;
  name?: string;
  location?: 'header' | 'query';
};
export type BodyKind = 'none' | 'json' | 'xml' | 'text' | 'form' | 'multipart' | 'binary';
export type RequestBody = {
  type: BodyKind;
  text?: string;
  source?: string;
  rows?: Row[];
  schema?: object;
};
export const extractionSources = [
  'jsonPath',
  'xPath',
  'header',
  'cookie',
  'status',
  'regex',
  'field',
  'hex',
] as const;
export type Extraction = {
  source: (typeof extractionSources)[number];
  expression: string;
  name: string;
  scope: 'runtime' | 'environment';
};
export const defaultSettings = {
  timeoutMs: 30000,
  connectTimeoutMs: 10000,
  maxRedirects: 10,
  followRedirects: true,
  cookies: true,
  maxResponseBytes: 50 * 1024 * 1024,
  verifyTls: true,
  compression: true,
};
export type RequestProxy = {
  kind: 'http' | 'socks5';
  host: string;
  port: number;
  username?: string;
  password?: string;
};
export type Settings = Partial<typeof defaultSettings> & {
  caFile?: string;
  origin?: string;
  httpVersion?: 'auto' | 'http1';
  proxy?: RequestProxy;
};
export const checkTargets = [
  'status',
  'time',
  'header',
  'jsonPath',
  'xPath',
  'body',
  'size',
  'field',
  'hex',
  'schema',
] as const;
export const checkOps = [
  'eq',
  'ne',
  'contains',
  'regex',
  'exists',
  'missing',
  'gt',
  'gte',
  'lt',
  'lte',
  'range',
  'lengthGt',
] as const;
export type CheckRule = {
  target: (typeof checkTargets)[number];
  selector: string;
  op: (typeof checkOps)[number];
  expected: string;
  label: string;
};
export type RequestData = {
  soap?: Soap | null;
  checks?: CheckRule[];
  responseSchemas?: Record<string, object>;
  name: string;
  method: string;
  url: string;
  params?: Row[];
  headers?: Row[];
  pathParams?: Record<string, string>;
  description?: string;
  auth?: Auth;
  body?: RequestBody;
  settings?: Settings;
  examples?: object[];
  variables?: Row[];
  preRequest?: Row[];
  extract?: Extraction[];
  schema?: object;
  tcp?: Partial<TcpConfig>;
};
export type Snapshot = {
  document: RequestData;
  revision: string;
  inheritedHeaders: Row[];
  inheritedAuth: Auth | null;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
function isRows(value: unknown): value is Row[] {
  return (
    Array.isArray(value) &&
    value.every(
      (r) =>
        isRecord(r) &&
        typeof r.name === 'string' &&
        typeof r.value === 'string' &&
        (r.enabled === undefined || typeof r.enabled === 'boolean') &&
        (r.description === undefined || typeof r.description === 'string') &&
        (r.file === undefined || typeof r.file === 'string'),
    )
  );
}
function isAuth(value: unknown) {
  return (
    isRecord(value) &&
    ['inherit', 'none', 'basic', 'bearer', 'apiKey', 'digest', 'oauth2'].includes(
      String(value.type),
    ) &&
    [undefined, 'clientCredentials', 'password'].includes(value.grant as string) &&
    [
      value.tokenUrl,
      value.clientId,
      value.scope,
      value.resourcePassword,
      value.username,
      value.name,
      value.secret,
      value.password,
      value.token,
      value.value,
    ].every((v) => v === undefined || typeof v === 'string') &&
    [undefined, 'query', 'header'].includes(value.location as string)
  );
}
function validDocument(d: RequestData) {
  return (
    isRecord(d) &&
    [d.name, d.method, d.url].every((v) => typeof v === 'string') &&
    [d.headers, d.params, d.variables, d.preRequest].every((v) => v === undefined || isRows(v)) &&
    (d.checks == null ||
      (Array.isArray(d.checks) &&
        d.checks.length <= 256 &&
        d.checks.every(
          (r) =>
            isRecord(r) &&
            checkTargets.includes(r.target) &&
            checkOps.includes(r.op) &&
            [r.label, r.selector, r.expected].every((s) => typeof s === 'string'),
        ))) &&
    (d.extract == null ||
      (Array.isArray(d.extract) &&
        d.extract.every(
          (rule) =>
            isRecord(rule) &&
            extractionSources.includes(rule.source) &&
            typeof rule.name === 'string' &&
            typeof rule.expression === 'string' &&
            ['runtime', 'environment'].includes(rule.scope),
        ))) &&
    (d.auth == null || isAuth(d.auth)) &&
    (d.tcp === undefined || validTcp(d.tcp)) &&
    (d.description == null || typeof d.description === 'string') &&
    (d.pathParams == null ||
      (isRecord(d.pathParams) &&
        Object.values(d.pathParams).every((v) => typeof v === 'string'))) &&
    (d.examples == null || Array.isArray(d.examples)) &&
    (d.settings == null ||
      (isRecord(d.settings) &&
        (d.settings.httpVersion === undefined ||
          ['auto', 'http1'].includes(d.settings.httpVersion)) &&
        (d.settings.proxy === undefined ||
          (isRecord(d.settings.proxy) &&
            ['http', 'socks5'].includes(d.settings.proxy.kind) &&
            typeof d.settings.proxy.host === 'string' &&
            Number.isInteger(d.settings.proxy.port) &&
            d.settings.proxy.port > 0 &&
            d.settings.proxy.port <= 65535 &&
            [d.settings.proxy.username, d.settings.proxy.password].every(
              (v) => v === undefined || typeof v === 'string',
            ))) &&
        (d.settings.origin === undefined || typeof d.settings.origin === 'string') &&
        (d.settings.caFile === undefined || typeof d.settings.caFile === 'string') &&
        Object.entries(defaultSettings).every(
          ([key, v]) =>
            d.settings?.[key as keyof typeof defaultSettings] === undefined ||
            typeof d.settings[key as keyof typeof defaultSettings] === typeof v,
        ))) &&
    (d.soap == null ||
      (isRecord(d.soap) &&
        ['1.1', '1.2'].includes(d.soap.version) &&
        typeof d.soap.action === 'string' &&
        [d.soap.headers, d.soap.operation, d.soap.username, d.soap.passwordVariable].every(
          (v) => v === undefined || typeof v === 'string',
        ) &&
        (d.soap.timestamp === undefined || typeof d.soap.timestamp === 'boolean') &&
        (d.soap.security === undefined || ['none', 'text', 'digest'].includes(d.soap.security)))) &&
    (d.body == null ||
      (isRecord(d.body) &&
        ['none', 'json', 'xml', 'text', 'form', 'multipart', 'binary'].includes(d.body.type) &&
        [d.body.text, d.body.source].every((v) => v === undefined || typeof v === 'string') &&
        (d.body.rows == null || isRows(d.body.rows))))
  );
}
export function checked(snapshot: Snapshot) {
  if (
    !validDocument(snapshot.document) ||
    !isRows(snapshot.inheritedHeaders) ||
    (snapshot.inheritedAuth != null && !isAuth(snapshot.inheritedAuth))
  )
    throw new UserError(tr('api.request.invalid'));
  return snapshot;
}
function splitUrl(url: string) {
  const delimiters = templateParts(
    url,
    (s) => s,
    (s) => ' '.repeat(s.length),
  );
  const hash = delimiters.indexOf('#');
  const address = hash < 0 ? url : url.slice(0, hash);
  const q = delimiters.slice(0, address.length).indexOf('?');
  return {
    base: q < 0 ? address : address.slice(0, q),
    query: q < 0 ? '' : address.slice(q + 1),
    fragment: hash < 0 ? '' : url.slice(hash),
  };
}
// Keep disabled rows and descriptions when editing the URL, including repeated parameter names.
export function queryRows(url: string, previous: Row[] = []): Row[] {
  const { query } = splitUrl(url);
  const available = previous.filter((r) => r.enabled !== false);
  const fresh = Array.from(
    new URLSearchParams(templateParts(query, (s) => s, encodeURIComponent)),
    ([name, value]) => {
      const index = available.findIndex((r) => r.name === name);
      const old = index < 0 ? {} : available.splice(index, 1)[0];
      return { ...old, name, value };
    },
  );
  previous.forEach((r, i) => {
    if (r.enabled === false || (!r.name && !r.value)) fresh.splice(Math.min(i, fresh.length), 0, r);
  });
  return fresh;
}
export function withQuery(url: string, rows: Row[]) {
  const { base, fragment } = splitUrl(url);
  const encode = (s: string) =>
    templateParts(s, (part) => new URLSearchParams([['', part]]).toString().slice(1));
  const query = rows
    .filter((r) => r.enabled !== false && (r.name || r.value))
    .map((r) => encode(r.name) + '=' + encode(r.value))
    .join('&');
  return base + (query ? '?' + query : '') + fragment;
}
// Keep templates intact for the Rust resolver, including arguments containing other templates.
function templateParts(
  value: string,
  literal: (s: string) => string,
  template: (s: string) => string = (s) => s,
) {
  let result = '',
    start = 0,
    depth = 0;
  for (const { index, 0: delimiter } of value.matchAll(/\{\{|\}\}/g)) {
    if (delimiter === '{{' && depth++ === 0) {
      result += literal(value.slice(start, index));
      start = index;
    } else if (delimiter === '}}' && depth > 0 && --depth === 0) {
      result += template(value.slice(start, index + 2));
      start = index + 2;
    }
  }
  return result + (depth ? template(value.slice(start)) : literal(value.slice(start)));
}
const pathToken = /\/:([\w-]+)(?=\/|$)/g;
function pathTokens(base: string) {
  // Preserve offsets while shielding the template contents from path syntax.
  return templateParts(
    base,
    (s) => s,
    (s) => ' '.repeat(s.length),
  ).matchAll(pathToken);
}
export function pathNames(url: string) {
  return [...new Set([...pathTokens(splitUrl(url).base)].map((m) => m[1]))];
}
export function inheritedRows(headers: Row[] = [], inherited: Row[] = []) {
  const local = new Set(
    headers.filter((h) => h.enabled !== false).map((h) => h.name.toLowerCase()),
  );
  return inherited.filter((h) => h.enabled !== false && !local.has(h.name.toLowerCase()));
}

export function urlWithPathParams(url: string, render: (name: string) => string) {
  let expanded = '',
    start = 0;
  for (const match of pathTokens(splitUrl(url).base)) {
    expanded += url.slice(start, match.index) + '/' + render(match[1]);
    start = match.index + match[0].length;
  }
  return expanded + url.slice(start);
}
export function encodePathTemplate(value: string) {
  return templateParts(value, encodeURIComponent);
}
export function wireRequest(d: RequestData, snap: Snapshot, mode: 'send' | 'preview' = 'send') {
  const url = urlWithPathParams(d.url, (name) => {
    const value = d.pathParams?.[name];
    if (!value && mode === 'preview') return ':' + name;
    if (!value) throw new UserError(tr('api.request.missingPath', { name }));
    return value.includes('{{') ? ':' + name : encodeURIComponent(value);
  });
  const { body } = d;
  return {
    soap: d.soap,
    method: d.method,
    pathParams: Object.fromEntries(
      Object.entries(d.pathParams ?? {}).filter(([, v]) => v.includes('{{')),
    ),
    variables: d.variables,
    preRequest: d.preRequest,
    extract: d.extract,
    checks: d.checks,
    responseSchemas: d.responseSchemas,
    url,
    headers: [...inheritedRows(d.headers, snap.inheritedHeaders), ...(d.headers ?? [])].filter(
      (r) => r.name.trim() && r.enabled !== false,
    ),
    auth: effectiveAuth(d, snap.inheritedAuth),
    settings: d.settings,
    body:
      body?.type === 'binary'
        ? { type: 'binary', file: body.source }
        : body && {
            type: body.type,
            text: body.text,
            rows: body.rows?.filter((r) => r.name && r.enabled !== false),
          },
  };
}

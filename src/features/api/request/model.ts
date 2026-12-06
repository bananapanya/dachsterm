import { tr } from '../../../lib/i18n';
import { UserError } from '../../../lib/ipc';

export type Row = {
  name: string;
  value: string;
  description?: string;
  enabled?: boolean;
  file?: string;
};
export type Auth = {
  type: 'inherit' | 'none' | 'basic' | 'bearer' | 'apiKey';
  username?: string;
  name?: string;
  location?: 'header' | 'query';
};
export type BodyKind = 'none' | 'json' | 'xml' | 'text' | 'form' | 'multipart' | 'binary';
export type RequestBody = { type: BodyKind; text?: string; source?: string; rows?: Row[] };
export const defaultSettings = {
  timeoutMs: 30000,
  connectTimeoutMs: 10000,
  maxRedirects: 10,
  followRedirects: true,
  cookies: true,
  maxResponseBytes: 50 * 1024 * 1024,
  verifyTls: true,
};
export type Settings = Partial<typeof defaultSettings> & { caFile?: string };
export type RequestData = {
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
    ['inherit', 'none', 'basic', 'bearer', 'apiKey'].includes(String(value.type)) &&
    [value.username, value.name].every((v) => v === undefined || typeof v === 'string') &&
    [undefined, 'query', 'header'].includes(value.location as string)
  );
}
function validDocument(d: RequestData) {
  return (
    isRecord(d) &&
    [d.name, d.method, d.url].every((v) => typeof v === 'string') &&
    [d.headers, d.params].every((v) => v === undefined || isRows(v)) &&
    (d.auth == null || isAuth(d.auth)) &&
    (d.description == null || typeof d.description === 'string') &&
    (d.pathParams == null ||
      (isRecord(d.pathParams) &&
        Object.values(d.pathParams).every((v) => typeof v === 'string'))) &&
    (d.examples == null || Array.isArray(d.examples)) &&
    (d.settings == null ||
      (isRecord(d.settings) &&
        (d.settings.caFile === undefined || typeof d.settings.caFile === 'string') &&
        Object.entries(defaultSettings).every(
          ([key, v]) =>
            d.settings?.[key as keyof typeof defaultSettings] === undefined ||
            typeof d.settings[key as keyof typeof defaultSettings] === typeof v,
        ))) &&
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
  const hash = url.indexOf('#');
  const address = hash < 0 ? url : url.slice(0, hash);
  const q = address.indexOf('?');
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
  const fresh = Array.from(new URLSearchParams(query), ([name, value]) => {
    const index = available.findIndex((r) => r.name === name);
    const old = index < 0 ? {} : available.splice(index, 1)[0];
    return { ...old, name, value };
  });
  previous.forEach((r, i) => {
    if (r.enabled === false || (!r.name && !r.value)) fresh.splice(Math.min(i, fresh.length), 0, r);
  });
  return fresh;
}
export function withQuery(url: string, rows: Row[]) {
  const { base, fragment } = splitUrl(url);
  const q = new URLSearchParams();
  for (const r of rows) if (r.enabled !== false && (r.name || r.value)) q.append(r.name, r.value);
  const query = q.toString();
  return base + (query ? '?' + query : '') + fragment;
}
const pathToken = /\/:([\w-]+)(?=\/|$)/g;
export function pathNames(url: string) {
  return [...new Set([...splitUrl(url).base.matchAll(pathToken)].map((m) => m[1]))];
}
export function effectiveAuth(d: RequestData, inherited: Auth | null): Auth {
  return !d.auth || d.auth.type === 'inherit' ? (inherited ?? { type: 'none' }) : d.auth;
}
export function inheritedRows(headers: Row[] = [], inherited: Row[] = []) {
  const local = new Set(
    headers.filter((h) => h.enabled !== false).map((h) => h.name.toLowerCase()),
  );
  return inherited.filter((h) => h.enabled !== false && !local.has(h.name.toLowerCase()));
}

export function authScope(draft: RequestData | null, inherited: Auth | null) {
  if (!draft) return '';
  const auth = effectiveAuth(draft, inherited);
  let origin = draft.url;
  try {
    origin = new URL(draft.url).origin;
  } catch {
    // An unfinished address is scoped to its exact text.
  }
  return JSON.stringify([
    origin,
    auth.type,
    auth.username ?? '',
    auth.name ?? '',
    auth.location ?? 'header',
  ]);
}

export function publicExample(body: string, secret: string, headers: Row[]) {
  const values = [
    secret,
    ...headers.filter((h) => privateField(h.name)).map((h) => h.value),
  ].filter(Boolean);
  const masked = values.reduce((text, value) => text.replaceAll(value, '••••'), body);
  try {
    const parsed: unknown = JSON.parse(masked);
    return JSON.stringify(parsed, (key, value: unknown) => (privateField(key) ? '••••' : value), 2);
  } catch {
    return masked;
  }
}

export function privateField(name: string) {
  return /authorization|cookie|password|passwd|token|apikey|secret|credential|signature/i.test(
    name.replace(/[-_]/g, ''),
  );
}
export function wireRequest(d: RequestData, snap: Snapshot) {
  const { base, query, fragment } = splitUrl(d.url);
  const url =
    base.replace(pathToken, (_, name: string) => {
      const value = d.pathParams?.[name];
      if (!value) throw new UserError(tr('api.request.missingPath', { name }));
      return '/' + encodeURIComponent(value);
    }) +
    (query ? '?' + query : '') +
    fragment;
  const { body } = d;
  return {
    method: d.method,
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

import {
  defaultSettings,
  pathNames,
  privateField,
  wireRequest,
  withQuery,
  type Auth,
  type RequestData,
  type Row,
} from '../request/model';

export const measurementMethods = ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'];
export const measurementTypes = [
  'application/json',
  'text/plain',
  'application/x-www-form-urlencoded',
];
export const measurementAcceptsBody = (method: string) => ['POST', 'PUT', 'PATCH'].includes(method);

export type MeasurementConstraint =
  | 'history'
  | 'method'
  | 'body'
  | 'contentType'
  | 'headers'
  | 'auth'
  | 'transport'
  | 'remote'
  | 'redacted';
export type MeasurementContext = {
  inheritedAuth?: Auth | null;
  secret?: string;
  historyOnly?: boolean;
  partialHistory?: boolean;
  remote?: boolean;
  root?: string;
  path?: string;
  environment?: string | null;
  clientCertificates?: { host: string }[];
  verifyTls?: boolean;
};
export type MeasurementSource = {
  root: string;
  path: string;
  environment: string;
  request: ReturnType<typeof wireRequest>;
  secret: string;
};
const controlledHeaders = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authorization',
  'upgrade',
  'te',
  'trailer',
  'expect',
]);
const masked = (value: string) =>
  value.includes('••••') || /^(?:(?:basic|bearer)\s+)?\*{3,}$/i.test(value.trim());
const privateUrl = (url: string) => {
  try {
    return [...new URL(url, 'http://example.invalid').searchParams.values()].some(masked);
  } catch {
    return false;
  }
};

function requiresCertificate(address: string, certificates: { host: string }[] = []) {
  if (!certificates.length) return false;
  try {
    const url = new URL(address);
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return (
      url.protocol === 'https:' &&
      certificates.some(({ host: pattern }) => {
        const name = pattern.replace(/^\[|\]$/g, '').toLowerCase();
        return (
          name === host ||
          (name.startsWith('*.') &&
            host.includes('.') &&
            host.slice(host.indexOf('.') + 1) === name.slice(2))
        );
      })
    );
  } catch {
    // A templated origin is checked by the engine after resolving the actual host.
    return false;
  }
}

export function measurementSeed(
  request: RequestData,
  inherited: Row[] = [],
  context: MeasurementContext = {},
) {
  const wire = wireRequest(
    request,
    {
      document: request,
      revision: '',
      inheritedHeaders: inherited,
      inheritedAuth: context.inheritedAuth ?? null,
    },
    'preview',
  );
  const constraints = new Set<MeasurementConstraint>();
  const { method, auth } = wire;
  const body = request.body;
  const accepts = measurementAcceptsBody(method);
  const copy = accepts && !request.soap && ['text', 'json', 'form'].includes(body?.type ?? '');
  const omittedBody = !!request.soap || (!!body && body.type !== 'none' && !copy);
  const mimeRows = wire.headers.filter((r) => r.name.toLowerCase() === 'content-type');
  const headers = wire.headers.filter((r) => r.name.toLowerCase() !== 'content-type');
  const declared = mimeRows[0]?.value.trim();
  const format =
    body?.type === 'form'
      ? measurementTypes[2]
      : body?.type === 'text'
        ? 'text/plain; charset=utf-8'
        : body?.type === 'json'
          ? 'application/json'
          : '';
  const contentType = declared ?? format;
  if (context.partialHistory ?? context.historyOnly) constraints.add('history');
  if (!measurementMethods.includes(method)) constraints.add('method');
  if (omittedBody) constraints.add('body');
  if (
    mimeRows.length > 1 ||
    (declared !== undefined && !accepts) ||
    ((declared !== undefined || contentType) &&
      !measurementTypes.includes(contentType.split(';')[0].trim().toLowerCase()))
  )
    constraints.add('contentType');
  if (
    wire.headers.some(
      (r) =>
        controlledHeaders.has(r.name.trim().toLowerCase()) ||
        (privateField(r.name) && !r.value.trim()),
    )
  )
    constraints.add('headers');
  const needsSecret = ['basic', 'bearer', 'apiKey'].includes(auth.type);
  const secret = context.secret || auth.secret || auth.token || auth.password || auth.value || '';
  if (
    auth.type === 'digest' ||
    auth.type === 'oauth2' ||
    (needsSecret && (!secret.trim() || masked(secret) || context.root === undefined)) ||
    (auth.type === 'apiKey' && !auth.name?.trim())
  )
    constraints.add('auth');
  const settings = request.settings;
  if (context.remote || (settings?.origin && settings.origin !== 'local'))
    constraints.add('remote');
  if (
    settings?.proxy ||
    settings?.caFile ||
    (settings?.verifyTls ?? context.verifyTls) === false ||
    requiresCertificate(wire.url, context.clientCertificates) ||
    settings?.httpVersion === 'http1' ||
    (['timeoutMs', 'connectTimeoutMs', 'maxRedirects', 'maxResponseBytes'] as const).some(
      (k) => settings?.[k] !== undefined && settings[k] !== defaultSettings[k],
    )
  )
    constraints.add('transport');
  if (
    masked(request.url) ||
    privateUrl(request.url) ||
    wire.headers.some((r) => masked(r.value)) ||
    pathNames(request.url).some((name) => !request.pathParams?.[name])
  )
    constraints.add('redacted');
  const source: MeasurementSource | undefined =
    context.root === undefined || constraints.size
      ? undefined
      : {
          root: context.root,
          path: context.path ?? '',
          environment: context.environment ?? '',
          request: { ...wire, checks: undefined, extract: undefined, responseSchemas: undefined },
          secret: context.secret ?? '',
        };
  return {
    url: wire.url,
    method,
    body: copy
      ? body?.type === 'form'
        ? withQuery(
            '',
            (body.rows ?? []).filter((r) => r.name),
          ).slice(1)
        : (body?.text ?? '')
      : '',
    headers,
    contentType,
    omittedBody,
    constraints: [...constraints],
    source,
  };
}
export type MeasurementSeed = ReturnType<typeof measurementSeed>;

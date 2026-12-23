import type { Auth, RequestData, Row } from './model';
import type { HttpResponse } from '../response/types';
import { contentType, responseBytes, responseText } from '../response/responseModel';
export function effectiveAuth(d: RequestData, inherited: Auth | null): Auth {
  return !d.auth || d.auth.type === 'inherit' ? (inherited ?? { type: 'none' }) : d.auth;
}
// The part of an address that says which server receives the request. An address that starts
// with a variable has no parseable origin, so its leading variable or authority stands in.
function server(address: string | undefined) {
  if (!address) return '';
  try {
    return new URL(address).origin;
  } catch {
    return (
      /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:\{\{[^{}]*\}\}|[^/?#{}])*/i.exec(address)?.[0] ?? address
    );
  }
}
// A typed credential is kept for one server and one kind of authentication. The fields a
// person fills in around it (user name, key name, client ID) do not name another receiver.
export function authScope(draft: RequestData | null, inherited: Auth | null) {
  if (!draft) return '';
  const auth = effectiveAuth(draft, inherited);
  return JSON.stringify([server(draft.url), auth.type, server(auth.tokenUrl)]);
}

// An issued token belongs to the exact client it was issued to.
export function tokenScope(draft: RequestData | null, inherited: Auth | null) {
  if (!draft) return '';
  const auth = effectiveAuth(draft, inherited);
  return JSON.stringify([
    authScope(draft, inherited),
    auth.tokenUrl,
    auth.clientId,
    auth.grant,
    auth.scope,
    auth.username ?? '',
  ]);
}

export function publicXml(text: string) {
  if (!text.includes('Password')) return text;
  return text.replace(
    /(<(?:[\w.-]+:)?Password\b[^>]*>)([\s\S]*?)(<\/(?:[\w.-]+:)?Password\s*>)/g,
    (_, start: string, value: string, end: string) =>
      start + (/^\s*(?:\{\{[^{}]+\}\}|\?|••••)?\s*$/.test(value) ? value : '••••') + end,
  );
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
    return publicXml(masked);
  }
}

export function privateField(name: string) {
  return /authorization|cookie|password|passwd|token|apikey|secret|credential|signature/i.test(
    name.replace(/[-_]/g, ''),
  );
}
export function exampleFromResponse(response: HttpResponse, secret: string, headers: Row[]) {
  const mime = contentType(response);
  if (!/json/i.test(mime) || response.truncated || response.size > 256 * 1024) return '';
  const text = responseText(responseBytes(response.bodyBase64), mime, '');
  try {
    JSON.parse(text);
    return publicExample(text, secret, headers);
  } catch {
    return '';
  }
}

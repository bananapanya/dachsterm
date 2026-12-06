import type { Auth, RequestData, Row } from './model';
import type { HttpResponse } from '../response/types';
import { contentType, responseBytes, responseText } from '../response/responseModel';
export function effectiveAuth(d: RequestData, inherited: Auth | null): Auth {
  return !d.auth || d.auth.type === 'inherit' ? (inherited ?? { type: 'none' }) : d.auth;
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
    auth.tokenUrl,
    auth.clientId,
    auth.grant,
    auth.scope,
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

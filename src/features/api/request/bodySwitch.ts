import type { RequestBody } from './model';

const raw = ['json', 'xml', 'text'];
const group = (type: RequestBody['type']) => (raw.includes(type) ? 'raw' : type);
const slot = (type: RequestBody['type']) => 'body:' + group(type);

/** Keep what was typed under one body kind while the request tab shows another. */
export function rememberBody(memory: Map<string, unknown> | null, body: RequestBody) {
  if (body.type !== 'none') memory?.set(slot(body.type), body);
}

/**
 * The body after choosing another kind. JSON, XML and text share their text. Any other
 * change brings back what that kind last held in this tab, so a wrong click loses nothing.
 */
export function switchBody(
  memory: Map<string, unknown> | null,
  body: RequestBody,
  type: RequestBody['type'],
): RequestBody {
  if (group(type) === group(body.type)) return { ...body, type };
  rememberBody(memory, body);
  const kept = memory?.get(slot(type)) as RequestBody | undefined;
  return kept ? { ...kept, type } : { type };
}

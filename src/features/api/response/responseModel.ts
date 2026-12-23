import type { HttpResponse } from './types';

export function responseBytes(base64: string) {
  const decoded = atob(base64);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = decoded.charCodeAt(i);
  return bytes;
}
export function responseText(bytes: Uint8Array, mime: string, override: string) {
  const declared = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(mime)?.[1];
  if (override || declared) {
    try {
      return new TextDecoder(override || declared).decode(bytes);
    } catch {
      /* Fall back to sniffing an unsupported charset. */
    }
  }
  if ((bytes[0] === 255 && bytes[1] === 254) || (bytes[0] === 254 && bytes[1] === 255))
    return new TextDecoder(bytes[0] === 255 ? 'utf-16le' : 'utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('euc-kr').decode(bytes);
  }
}
export const contentType = (response: HttpResponse) =>
  response.headers.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? '';
const extensions: [RegExp, string][] = [
  [/json/i, 'json'],
  [/xml/i, 'xml'],
  [/^text\/html/i, 'html'],
  [/^text\/csv/i, 'csv'],
  [/^text\//i, 'txt'],
  [/^application\/pdf/i, 'pdf'],
  [/^application\/zip/i, 'zip'],
  [/^image\/(png|jpeg|gif|webp|bmp|avif)/i, '$1'],
];
/** The name to suggest when saving a received body: the server's own, else the address's. */
export function responseFileName(response: HttpResponse) {
  const disposition =
    response.headers.find((h) => h.name.toLowerCase() === 'content-disposition')?.value ?? '';
  const encoded = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disposition)?.[1];
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(disposition);
  let name = '';
  try {
    name = encoded ? decodeURIComponent(encoded.trim()) : '';
  } catch {
    // A malformed encoded name falls back to the plain one.
  }
  name ||= (plain?.[1] ?? plain?.[2] ?? '').trim();
  if (!name) {
    const path = (response.timeline.at(-1)?.url ?? response.sent.url).split(/[?#]/)[0];
    const last =
      path
        .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '')
        .split('/')
        .at(-1) ?? '';
    try {
      name = decodeURIComponent(last);
    } catch {
      name = last;
    }
  }
  name = name.split(/[\\/]/).at(-1) ?? '';
  if (!name || name.includes('•')) name = 'response';
  if (/\.[A-Za-z0-9]{1,8}$/.test(name)) return name;
  const mime = contentType(response);
  const match = extensions.find(([pattern]) => pattern.test(mime));
  if (!match) return name;
  const extension = match[1].startsWith('$')
    ? (match[0].exec(mime)?.[1].toLowerCase().replace('jpeg', 'jpg') ?? '')
    : match[1];
  return name + '.' + extension;
}
export function curlOf(sent: HttpResponse['sent']) {
  const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  const args = [
    'curl',
    '-X',
    quote(sent.method),
    ...sent.headers.flatMap((h) => ['-H', quote(h.name + ': ' + h.value)]),
  ];
  if (sent.body) args.push('--data-raw', quote(sent.body));
  return [...args, '--', quote(sent.url)].join(' ');
}
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
// A whole number JavaScript cannot hold exactly, such as a 64-bit ID, is carried as marked
// text so the tree shows and copies the digits the server sent, as the code view does.
const EXACT = '\u0000#';
export function parseJsonExact(source: string): Json {
  if (!/\d{16}/.test(source)) return JSON.parse(source) as Json;
  JSON.parse(source);
  return JSON.parse(
    source.replace(/"(?:\\[\s\S]|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (token) =>
      token[0] === '"' || !/^-?\d+$/.test(token) || Number.isSafeInteger(Number(token))
        ? token
        : JSON.stringify(EXACT + token),
    ),
  ) as Json;
}
/** JSON text of a value from `parseJsonExact`, with the exact digits back in place. */
export function showJson(value: Json) {
  return JSON.stringify(value).replace(/"\\u0000#(-?\d+)"/g, '$1');
}
/** The text a check compares: a string as it is, anything else as JSON. */
export function jsonText(value: Json) {
  return typeof value === 'string' && !value.startsWith(EXACT) ? value : showJson(value);
}
const object = (v: Json): v is Json[] | Record<string, Json> => v !== null && typeof v === 'object';
export type JsonMatch = { path: string; value: Json };
export const jsonKey = (path: string, key: string) =>
  /^[A-Za-z_$][\w$]*$/.test(key) ? path + '.' + key : path + '[' + JSON.stringify(key) + ']';
function child({ value, path }: JsonMatch, key: string): JsonMatch[] {
  if (!object(value) || !Object.hasOwn(value, key)) return [];
  if (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key)) return [];
  return [
    {
      value: (value as Record<string, Json>)[key],
      path: Array.isArray(value) ? path + '[' + key + ']' : jsonKey(path, key),
    },
  ];
}
function children(match: JsonMatch) {
  return object(match.value) ? Object.keys(match.value).flatMap((key) => child(match, key)) : [];
}

/** Each match carries its path in the original document for the tree's copy action. */
export function jsonMatches(root: Json, filter: string): JsonMatch[] {
  if (!filter.startsWith('$')) throw new SyntaxError();
  let at = 1;
  let matches: JsonMatch[] = [{ value: root, path: '$' }];
  const token =
    /(\.\.?)([\w$-]+|\*)|\[(\d+|\*)\]|\[(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\]|\[\?\(@\.([\w$-]+)\s*==\s*('[^']*'|"(?:[^"\\]|\\.)*"|true|false|null|-?\d+(?:\.\d+)?)\)\]/y;
  while (at < filter.length) {
    token.lastIndex = at;
    const m = token.exec(filter);
    if (!m) throw new SyntaxError();
    at = token.lastIndex;
    if (m[6]) {
      const target: Json = m[7].startsWith("'") ? m[7].slice(1, -1) : JSON.parse(m[7]);
      matches = matches
        .flatMap(children)
        .filter((v) => child(v, m[6]).some((match) => match.value === target));
      continue;
    }
    const key =
      m[2] ??
      m[3] ??
      (m[4] === undefined ? m[5].replace(/\\(['\\])/g, '$1') : JSON.parse('"' + m[4] + '"'));
    const wildcard = (m[2] ?? m[3]) === '*';
    const next: JsonMatch[] = [];
    const pending = matches.slice().reverse();
    while (pending.length) {
      const node = pending.pop()!;
      const nested = wildcard || m[1] === '..' ? children(node) : [];
      for (const value of wildcard ? nested : child(node, key)) next.push(value);
      if (m[1] === '..')
        for (let i = nested.length - 1; i >= 0; i--)
          if (object(nested[i].value)) pending.push(nested[i]);
    }
    matches = next;
  }
  return matches;
}

export function parseXml(source: string) {
  if (/<!DOCTYPE/i.test(source)) throw new SyntaxError();
  const doc = new DOMParser().parseFromString(source, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new SyntaxError();
  return doc;
}
export function xmlPath(doc: XMLDocument, path: string): (Node | string)[] {
  const namespaces = (prefix: string | null) => {
    const root = doc.documentElement.lookupNamespaceURI(prefix);
    if (root) return root;
    for (const el of doc.getElementsByTagName('*')) {
      const uri = el.lookupNamespaceURI(prefix);
      if (uri) return uri;
    }
    return null;
  };
  // Only rewrite element steps; quoted predicates, functions and attribute tests keep XPath semantics.
  const expr = path.replace(
    /'[^']*'|"[^"]*"|(\/{1,2})([\p{L}_][\p{L}\p{N}_.-]*)(?![\p{L}\p{N}_.:-]|\s*\()/gu,
    (step, axis: string | undefined, name: string) =>
      axis ? axis + "*[local-name()='" + name + "']" : step,
  );
  const found = doc.evaluate(expr, doc, namespaces, XPathResult.ANY_TYPE, null);
  switch (found.resultType) {
    case XPathResult.STRING_TYPE:
      return [found.stringValue];
    case XPathResult.NUMBER_TYPE:
      return [String(found.numberValue)];
    case XPathResult.BOOLEAN_TYPE:
      return [String(found.booleanValue)];
    default: {
      const nodes: Node[] = [];
      for (let node = found.iterateNext(); node; node = found.iterateNext()) nodes.push(node);
      return nodes;
    }
  }
}

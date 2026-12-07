import { safeBody, safeUrl, scrub } from '../exchange/curl';
import { publicXml, type RequestData } from '../request/model';
import { historyDocument, type HistoryEntry } from './history';

// History can replay the original request in memory. Only its shareable form belongs on disk.
export function filedHistoryDocument(entry: HistoryEntry, original: RequestData) {
  const doc = structuredClone(original);
  const custom = doc.auth?.type === 'apiKey' ? doc.auth.name : undefined;
  const issues: string[] = [];
  function field(name: string, value: string) {
    return scrub(
      name,
      value,
      issues,
      /^(?:private[-_]?key|passphrase)$/i.test(name) ? name : custom,
    );
  }
  doc.url = /^\w+:\/\/[^/?#]*@/.test(doc.url)
    ? historyDocument(entry).url
    : safeUrl(doc.url, issues, custom);
  for (const rows of [doc.params, doc.headers, doc.variables, doc.preRequest, doc.body?.rows])
    for (const row of rows ?? []) row.value = field(row.name, row.value);
  if (doc.body) doc.body = safeBody(doc.body, issues);
  if (doc.soap?.headers) doc.soap.headers = publicXml(doc.soap.headers);
  if (doc.auth) {
    for (const key of ['secret', 'token', 'password', 'value', 'resourcePassword'] as const) {
      const value = doc.auth[key];
      if (value) doc.auth[key] = scrub(key, value, issues, key);
    }
    if (doc.auth.tokenUrl) doc.auth.tokenUrl = safeUrl(doc.auth.tokenUrl, issues, custom);
  }
  if (doc.settings?.proxy?.password)
    doc.settings.proxy.password = field('password', doc.settings.proxy.password);
  if (doc.pathParams)
    for (const [name, value] of Object.entries(doc.pathParams))
      doc.pathParams[name] = field(name, value);
  for (const check of doc.checks ?? [])
    if (check.selector && typeof check.expected === 'string')
      check.expected = field(check.selector, check.expected);
  return doc;
}

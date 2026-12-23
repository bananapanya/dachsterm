// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  authScope,
  checked,
  effectiveAuth,
  inheritedRows,
  publicExample,
  pathNames,
  queryRows,
  wireRequest,
  withQuery,
  type RequestData,
  type Snapshot,
} from './model';
import { requestState } from './useRequest';
import { formatBody } from './formatBody';

const doc: RequestData = {
  name: 'order',
  method: 'GET',
  url: 'http://example.test/order/:id?q=:id',
  pathParams: { id: 'a/b' },
};
const snapshot: Snapshot = {
  document: doc,
  revision: '1',
  inheritedHeaders: [],
  inheritedAuth: null,
};
describe('request fields', () => {
  it('synchronizes ordered duplicates, disabled parameters, labels and a fragment', () => {
    const rows = [
      { name: 'p', value: 'a b', description: 'first' },
      { name: 'off', value: 'v', enabled: false },
      { name: 'p', value: '한글' },
    ];
    const url = withQuery('https://example.test/p?old=value#one', rows);
    expect(url).toBe('https://example.test/p?p=a+b&p=%ED%95%9C%EA%B8%80#one');
    expect(queryRows(url, rows)).toEqual(rows);
    expect(queryRows(url.replace('a+b', 'new'), rows)[0]).toEqual({ ...rows[0], value: 'new' });
  });
  it('preserves nested dynamic arguments through query and path editing', () => {
    const value = "item {{$randomPick 'a&b+#c' '{{nested}}' #2}}";
    const base = 'https://{{host}}/orders/:id';
    const rows = [{ name: 'query', value }];
    const url = withQuery(base + '?old=true#tail', rows);
    expect(url).toBe(base + "?query=item+{{$randomPick 'a&b+#c' '{{nested}}' #2}}#tail");
    expect(queryRows(url)).toEqual(rows);
    const wire = wireRequest({ ...doc, url, pathParams: { id: '{{id}}' } }, snapshot);
    expect(wire.url).toBe(url);
    expect(wire.pathParams).toEqual({ id: '{{id}}' });
  });
  it('encodes path parameters only in complete path segments', () => {
    expect(pathNames(doc.url)).toEqual(['id']);
    expect(wireRequest(doc, snapshot).url).toBe('http://example.test/order/a%2Fb?q=:id');
    expect(() => wireRequest({ ...doc, pathParams: {} }, snapshot)).toThrow();
    expect(wireRequest({ ...doc, pathParams: { id: '' } }, snapshot, 'preview').url).toBe(doc.url);
  });
  it('combines inherited headers and auth without sharing credential values across origins', () => {
    const inherited = [
      { name: 'accept', value: 'a' },
      { name: 'other', value: 'b' },
    ];
    expect(inheritedRows([{ name: 'Accept', value: 'text/plain' }], inherited)).toEqual(
      inherited.slice(1),
    );
    expect(effectiveAuth(doc, { type: 'bearer' })).toEqual({ type: 'bearer' });
    expect(effectiveAuth({ ...doc, auth: { type: 'none' } }, { type: 'basic' })).toEqual({
      type: 'none',
    });
    expect(authScope(doc, null)).not.toBe(
      authScope({ ...doc, url: 'https://other.example' }, null),
    );
    const templated = { ...doc, url: '{{baseUrl}}/orders?page=1' };
    expect(authScope(templated, null)).toBe(
      authScope({ ...templated, url: '{{baseUrl}}/orders/7?page=2' }, null),
    );
    expect(authScope(templated, null)).not.toBe(
      authScope({ ...templated, url: '{{otherUrl}}/orders' }, null),
    );
    expect(authScope({ ...doc, url: 'https://{{host}}/a' }, null)).not.toBe(
      authScope({ ...doc, url: 'https://{{host}}.evil.example/a' }, null),
    );
    const basic = { ...doc, auth: { type: 'basic' as const, username: 'a' } };
    expect(authScope(basic, null)).toBe(
      authScope({ ...basic, auth: { ...basic.auth, username: 'ab' } }, null),
    );
    expect(publicExample('marker: example-value', 'example-value', [])).toBe('marker: ••••');
    expect(authScope(doc, { type: 'apiKey', name: 'X-Example', location: 'query' })).toBe(
      authScope(doc, { location: 'query', name: 'X-Example', type: 'apiKey' }),
    );
  });
  it('treats binary sources separately from metadata sidecars', () => {
    expect(
      wireRequest({ ...doc, body: { type: 'binary', source: 'data/blob' } }, snapshot).body,
    ).toEqual({ type: 'binary', file: 'data/blob' });
    expect(
      wireRequest({ ...doc, body: { type: 'text', text: 'one\ntwo' } }, snapshot).body?.text,
    ).toBe('one\ntwo');
  });
  it('opens portable rules that omit inapplicable fields and rejects invalid typed rules', () => {
    const withChecks = (checks: unknown) =>
      ({ ...snapshot, document: { ...doc, checks } }) as Snapshot;
    const status = { target: 'status', op: 'eq', expected: '200' };
    const exists = { target: 'header', op: 'exists', selector: 'Content-Type' };
    expect(checked(withChecks([status, exists])).document.checks).toEqual([
      { ...status, label: '', selector: '' },
      { ...exists, label: '', expected: '' },
    ]);
    expect(() => checked(withChecks([{ ...status, selector: 12 }]))).toThrow('checks[0].selector');
    expect(() => checked(withChecks([{ target: 'status', op: 'eq' }]))).toThrow();
  });
  it('rejects malformed persisted fields before rendering them', () => {
    expect(() =>
      checked({
        ...snapshot,
        document: { ...doc, headers: [{ name: 5 }] } as unknown as RequestData,
      }),
    ).toThrow();
  });
  it('formats JSON without losing large integers, repeated keys or escaped strings', () => {
    expect(formatBody('json', '{"id":9007199254740993,"id":[false,"a:b"]}')).toBe(
      '{\n  "id": 9007199254740993,\n  "id": [\n    false,\n    "a:b"\n  ]\n}',
    );
    expect(() => formatBody('json', '[')).toThrow();
  });
  it('formats XML without changing mixed text and respects preserved whitespace', () => {
    expect(formatBody('xml', '<r><x>one <b/> two</x><z xml:space="preserve">  <a/> </z></r>')).toBe(
      '<r>\n  <x>one <b/> two</x>\n  <z xml:space="preserve">  <a/> </z>\n</r>',
    );
  });
});
describe('request revision conflicts', () => {
  const initial = { base: snapshot, draft: doc, conflict: null };
  const local = { ...doc, method: 'POST' },
    disk = { ...snapshot, document: { ...doc, method: 'PATCH' }, revision: '2' };
  it('reloads a clean tab and retains dirty changes until the user chooses', () => {
    expect(requestState(initial, { kind: 'read', snapshot: disk }).draft).toBe(disk.document);
    const dirty = requestState(initial, { kind: 'edit', update: () => local });
    const conflict = requestState(dirty, { kind: 'read', snapshot: disk });
    expect(conflict.draft).toBe(local);
    expect(conflict.conflict).toBe(disk);
    expect(requestState(conflict, { kind: 'useDisk' }).draft).toBe(disk.document);
  });
  it('keeps typing during a save after the disk acknowledges the earlier edit', () => {
    const newer = { ...local, url: 'https://example.test/new' };
    const saved = { ...snapshot, document: local, revision: '3' };
    const next = requestState(
      { ...initial, draft: newer },
      { kind: 'saved', sent: local, snapshot: saved },
    );
    expect(next.draft).toBe(newer);
    expect(next.base).toBe(saved);
  });
});

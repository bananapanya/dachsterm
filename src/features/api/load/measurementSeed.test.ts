import { describe, expect, it } from 'vitest';
import { measurementSeed } from './measurementSeed';
import type { RequestData } from '../request/model';

const request: RequestData = {
  name: 'order',
  method: 'POST',
  url: '{{base}}/orders/:id?tag=a&tag=b',
  pathParams: { id: 'x/y' },
};
const context = { root: 'Orders', path: 'create.req.json', environment: 'dev' };

describe('server measurement request source', () => {
  it('keeps the normal wire request and environment, with inherited authentication, path escaping and repeated headers', () => {
    const headers = [
      { name: 'X-Mode', value: 'request' },
      { name: 'X-Tag', value: 'a' },
      { name: 'X-Tag', value: 'b' },
      { name: 'Disabled', value: 'ignore', enabled: false },
    ];
    const source = measurementSeed(
      {
        ...request,
        headers,
        body: {
          type: 'form',
          rows: [
            { name: 'x', value: 'a b' },
            { name: 'x', value: '' },
            { name: 'x', value: 'ignore', enabled: false },
          ],
        },
      },
      [
        { name: 'x-mode', value: 'collection' },
        { name: 'trace', value: '{{trace}}' },
      ],
      { ...context, inheritedAuth: { type: 'bearer', secret: '{{credential}}' } },
    );
    expect(source.constraints).toEqual([]);
    expect(source.url).toBe('{{base}}/orders/x%2Fy?tag=a&tag=b');
    expect(source.body).toBe('x=a+b&x=');
    expect(source.headers).toEqual([{ name: 'trace', value: '{{trace}}' }, ...headers.slice(0, 3)]);
    expect(source.source).toMatchObject({
      ...context,
      secret: '',
      request: {
        auth: { type: 'bearer', secret: '{{credential}}' },
        url: source.url,
        headers: source.headers,
      },
    });
  });
  it('keeps dynamic path bindings for the Rust resolver and a typed credential only in the source', () => {
    const seed = measurementSeed(
      {
        ...request,
        pathParams: { id: '{{identifier}}' },
        auth: { type: 'apiKey', name: 'access', location: 'query' },
      },
      [],
      { ...context, secret: 'ephemeral input' },
    );
    expect(seed.constraints).toEqual([]);
    expect(seed.url).not.toContain('ephemeral input');
    expect(seed.headers).toEqual([]);
    expect(seed.source?.request.pathParams).toEqual({ id: '{{identifier}}' });
    expect(seed.source?.secret).toBe('ephemeral input');
  });
  it('blocks only matching client certificates on TLS destinations', () => {
    const source = (url: string) =>
      measurementSeed({ ...request, url }, [], {
        ...context,
        clientCertificates: [{ host: '*.service.test' }],
      });
    expect(source('https://api.service.test/orders').constraints).toContain('transport');
    expect(source('https://other.test/orders').constraints).toEqual([]);
    expect(source('http://api.service.test/orders').constraints).toEqual([]);
    expect(source('https://deep.api.service.test/orders').constraints).toEqual([]);
  });
  it('keeps unsupported requests closed and recognizes redactions in older history', () => {
    const seed = measurementSeed(
      {
        ...request,
        method: 'PROPFIND',
        url: 'https://example.test/?q=%2A%2A%2A',
        auth: { type: 'oauth2' },
        body: { type: 'multipart' },
        settings: { origin: 'ssh-profile', verifyTls: false },
        headers: [{ name: 'Host', value: 'other.test' }],
      },
      [],
      { ...context, historyOnly: true },
    );
    expect(new Set(seed.constraints)).toEqual(
      new Set(['history', 'method', 'body', 'headers', 'auth', 'remote', 'transport', 'redacted']),
    );
    expect(seed.source).toBeUndefined();
    expect(
      measurementSeed(
        { ...request, headers: [{ name: 'Authorization', value: 'Bearer ***' }] },
        [],
        context,
      ).constraints,
    ).toContain('redacted');
    expect(measurementSeed({ ...request, pathParams: {} }, [], context).constraints).toContain(
      'redacted',
    );
  });
  it('rejects a missing credential or partially reconstructable history, accepts complete history and empty body with POST', () => {
    expect(measurementSeed(request, [], context).contentType).toBe('');
    expect(
      measurementSeed({ ...request, body: { type: 'text', text: '' } }, [], context).contentType,
    ).toBe('text/plain; charset=utf-8');
    expect(
      measurementSeed({ ...request, auth: { type: 'basic', username: 'test' } }, [], context)
        .constraints,
    ).toContain('auth');
    expect(measurementSeed(request, [], { ...context, historyOnly: true }).source).toBeUndefined();
    expect(
      measurementSeed(request, [], { ...context, historyOnly: true, partialHistory: false }).source
        ?.request.body,
    ).toBeUndefined();
    expect(
      measurementSeed(
        {
          ...request,
          headers: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }],
        },
        [],
        context,
      ).constraints,
    ).toEqual([]);
  });
});

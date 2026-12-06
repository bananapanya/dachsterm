import { describe, expect, it } from 'vitest';
import { parseCurl, exportCurl } from './curl';
import type { RequestData, Snapshot } from '../request/model';

describe('copied curl requests', () => {
  it('reads quoted words, continuation lines, repeat headers, method and JSON', () => {
    const input =
      "curl 'https://example.test/orders' \\\r\n --request=PATCH -H'Content-Type: application/json' -H 'X-Test: one' -H 'X-Test: two' --data-raw '{\"name\":\"O'\\''Brien\"}'";
    const { document: d } = parseCurl(input);
    expect(d.method).toBe('PATCH');
    expect(d.body).toEqual({ type: 'json', text: '{"name":"O\'Brien"}' });
    expect(d.headers?.map((h) => h.value)).toEqual(['application/json', 'one', 'two']);
    const base: Snapshot = {
      revision: '1',
      inheritedAuth: null,
      inheritedHeaders: [],
      document: d,
    };
    expect(parseCurl(exportCurl(d, base, '')).document).toEqual(d);
  });
  it('drops literal credential values and preserves variable references', () => {
    const { document, issues } = parseCurl(
      'curl --url \'https://example.test/a?api_key=sample\' -u user:sample -H \'Authorization: Bearer sample\' --json \'{"password":"sample","token":"{{existing}}"}\'',
    );
    expect(issues).toContain('api_key');
    expect(JSON.stringify(document)).not.toContain('sample');
    expect(document.body?.text).toContain('{{existing}}');
  });
  it('keeps path templates in the URL and removes sensitive path values before percent encoding', () => {
    const temporary = 'disposable/a b';
    const doc: RequestData = {
      name: 'item',
      method: 'GET',
      url: 'https://{{host}}/:category/:item/:token/:custom/:id?path=/:token',
      pathParams: {
        category: 'a/b',
        item: 'order {{number}}/x',
        token: 'raw/value',
        custom: 'custom/sample',
        id: temporary,
      },
      auth: { type: 'apiKey', name: 'custom', location: 'header' },
    };
    const base: Snapshot = {
      revision: '',
      inheritedAuth: null,
      inheritedHeaders: [],
      document: doc,
    };
    const exported = exportCurl(doc, base, temporary);
    expect(exported).toContain(
      '/a%2Fb/order%20{{number}}%2Fx/{{token}}/{{custom}}/{{credential}}?path=/:token',
    );
    for (const raw of [temporary, 'raw/value', 'custom/sample']) {
      expect(exported).not.toContain(raw);
      expect(exported).not.toContain(encodeURIComponent(raw));
    }
  });
  it('keeps Digest authentication in either option order and exports OAuth without a token', () => {
    const url = 'https://example.test';
    for (const options of ['--digest -u user:{{key}}', '-u user:{{key}} --digest']) {
      const { document } = parseCurl('curl ' + options + ' ' + url);
      const base: Snapshot = { revision: '', inheritedAuth: null, inheritedHeaders: [], document };
      expect(document.auth?.type).toBe('digest');
      expect(parseCurl(exportCurl(document, base, '')).document.auth).toEqual(document.auth);
      const command = exportCurl(
        { ...document, auth: { type: 'oauth2', secret: '{{clientSecret}}' } },
        base,
        '',
      );
      expect(command).toContain('Bearer {{access_token}}');
      expect(command).not.toContain('{{clientSecret}}');
    }
  });
  it('imports form data, file parts and GET parameters', () => {
    expect(
      parseCurl("curl https://example.test -F 'docs=@data/order.txt' --form-string 'mode=@value'")
        .document.body?.rows,
    ).toEqual([
      { name: 'docs', value: '', file: 'data/order.txt' },
      { name: 'mode', value: '@value' },
    ]);
    expect(
      parseCurl("curl -G 'https://example.test/path?q=1#part' --data-urlencode 'name=a b'").document
        .url,
    ).toBe('https://example.test/path?q=1&name=a%20b#part');
  });
  it('rejects incomplete or unsupported commands without treating them as requests', () => {
    for (const input of [
      "curl 'oops",
      'curl -K config https://example.test',
      'curl https://example.test/a https://example.test/b',
      'curl https://example.test | cat',
      'curl http://name:pass@example.test',
    ]) {
      expect(() => parseCurl(input)).toThrow();
    }
  });
});

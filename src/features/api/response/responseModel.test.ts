// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  curlOf,
  jsonMatches,
  jsonText,
  parseJsonExact,
  parseXml,
  responseFileName,
  responseText,
  showJson,
  xmlPath,
  type Json,
} from './responseModel';
import type { HttpResponse } from './types';
import { inertHtml } from './ResponseBody';
describe('response representations', () => {
  it('keeps the digits of whole numbers beyond exact range and leaves text that looks like one', () => {
    const source =
      '{"id":9007199254740993,"neg":-1234567890123456789,"text":"9007199254740993","small":42,"ratio":0.5,"list":[18446744073709551615]}';
    const parsed = parseJsonExact(source) as Record<string, Json>;
    expect(showJson(parsed)).toBe(source);
    expect(jsonText(parsed.id)).toBe('9007199254740993');
    expect(jsonText(parsed.text)).toBe('9007199254740993');
    expect(showJson(parsed.text)).toBe('"9007199254740993"');
    expect(parsed.small).toBe(42);
    expect(() => parseJsonExact('{"a":12345678901234567890,}')).toThrow();
  });
  it("suggests the server's file name, then the address, then a name by type", () => {
    const response = (url: string, headers: [string, string][]) =>
      ({
        headers: headers.map(([name, value]) => ({ name, value })),
        sent: { url, method: 'GET', headers: [], body: '' },
        timeline: [],
      }) as unknown as HttpResponse;
    expect(
      responseFileName(
        response('https://a.test/x', [
          [
            'Content-Disposition',
            'attachment; filename="fallback.bin"; filename*=UTF-8\'\'%EB%B3%B4%EA%B3%A0%EC%84%9C.xlsx',
          ],
        ]),
      ),
    ).toBe('보고서.xlsx');
    expect(
      responseFileName(
        response('https://a.test/x', [
          ['content-disposition', 'attachment; filename="../up/a.zip"'],
        ]),
      ),
    ).toBe('a.zip');
    expect(responseFileName(response('https://a.test/files/report%20v2.pdf?download=1', []))).toBe(
      'report v2.pdf',
    );
    expect(
      responseFileName(
        response('https://a.test/orders/7', [['Content-Type', 'application/json; charset=utf-8']]),
      ),
    ).toBe('7.json');
    expect(responseFileName(response('https://a.test/', [['Content-Type', 'image/jpeg']]))).toBe(
      'response.jpg',
    );
    expect(responseFileName(response('••••', []))).toBe('response');
  });
  const jsonPath = (root: Parameters<typeof jsonMatches>[0], filter: string) =>
    jsonMatches(root, filter).map((match) => match.value);
  const root = {
    orders: [
      { id: 1, ok: true },
      { id: 2, ok: false },
    ],
    'a.b': null,
  };
  it('filters repeated, quoted and nested JSON fields and rejects unsupported expressions', () => {
    expect(jsonMatches(root, '$.orders[?(@.id==2)]')[0].path).toBe('$.orders[1]');
    expect(jsonPath(root, '$..id')).toEqual([1, 2]);
    expect(jsonPath(root, '$.orders[?(@.ok==false)].id')).toEqual([2]);
    expect(jsonPath(root, "$['a.b']")).toEqual([null]);
    expect(jsonPath(root, '$.orders[*].id')).toEqual([1, 2]);
    expect(jsonPath(root, '$.constructor')).toEqual([]);
    expect(() => jsonPath(root, '$.orders[cat()]')).toThrow();
  });
  it('resolves XML elements and attributes and returns scalar XPath results', () => {
    const doc = parseXml('<orders xmlns:x="urn:x"><x:order id="3"/></orders>');
    expect(xmlPath(doc, '//x:order/@id').map((n) => (n as Node).nodeValue)).toEqual(['3']);
    expect(xmlPath(doc, 'count(//x:order)')).toEqual(['1']);
    expect(() => parseXml('<a>')).toThrow();
  });
  it('honors charset and explicit override on legacy bytes', () => {
    const bytes = Uint8Array.of(0xc7, 0xd1);
    expect(responseText(bytes, 'text/plain; charset=EUC-KR', '')).toBe('한');
    expect(responseText(bytes, 'text/plain; charset=UTF-8', 'euc-kr')).toBe('한');
    expect(responseText(bytes, '', '')).toBe('한');
  });
  it('keeps inert markup and excludes resource and navigation attributes', () => {
    const html = inertHtml(
      '<div class="banner"><b>message</b><a href="/other">link</a><img src="/photo"></div>',
    );
    expect(html).toContain('<b>message</b>');
    expect(html).not.toMatch(/class=|<img|href=|src=|<a\b/);
    expect(html).toContain("default-src 'none'");
  });
  it('quotes resolved request fields for a shell', () => {
    const cmd = curlOf({ method: 'PUT', url: 'http://localhost/a', headers: [], body: "one'two" });
    expect(cmd).toBe("curl -X 'PUT' --data-raw 'one'\\''two' -- 'http://localhost/a'");
  });
});

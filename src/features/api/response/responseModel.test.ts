// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { curlOf, jsonMatches, parseXml, responseText, xmlPath } from './responseModel';
import { inertHtml } from './ResponseBody';
describe('response representations', () => {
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

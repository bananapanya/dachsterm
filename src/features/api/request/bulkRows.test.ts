import { describe, expect, it } from 'vitest';
import { bulkText, parseBulkRows } from './bulkRows';

describe('key/value bulk editing', () => {
  it('keeps duplicate metadata when one value changes and the other moves to the start', () => {
    const original = [
      { name: 'X-ID', value: 'one', enabled: false, description: 'first' },
      { name: 'x-id', value: 'two', description: 'second' },
    ];
    expect(parseBulkRows('x-id: two\r\nX-ID: changed:\r\nEmpty:', original, true)).toEqual({
      rows: [original[1], { ...original[0], value: 'changed:' }, { name: 'Empty', value: '' }],
    });
  });
  it('round-trips punctuation and multiline parameter data, preserves spaces and masks secrets', () => {
    const original = [
      { name: 'next:url', value: 'https://host.test/path?v=1:2' },
      { name: 'path', value: '\\share\\new' },
      { name: ' key ', value: 'a\nb\r' },
      { name: 'Authorization', value: 'sample-masked-content', enabled: false },
      { name: '', value: ' anonymous' },
    ];
    const text = bulkText(original);
    expect(text).not.toContain('sample-masked-content');
    expect(parseBulkRows(text, original, false)).toEqual({ rows: original });
    expect(parseBulkRows('next=https://host.test:8443/a\nflag:', [], false)).toEqual({
      rows: [
        { name: 'next', value: 'https://host.test:8443/a' },
        { name: 'flag', value: '' },
      ],
    });
  });
  it('reports the invalid line before applying edits and keeps sensitive values out of a renamed public key', () => {
    expect(parseBulkRows('a: b\n\ninvalid', [], false)).toEqual({ line: 3 });
    const original = [
      { name: 'Authorization', value: 'sample-masked-content', description: 'from account' },
    ];
    expect(parseBulkRows('Public: ••••', original, true)).toEqual({
      rows: [{ name: 'Public', value: '••••', description: 'from account' }],
    });
  });
});

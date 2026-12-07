import { describe, expect, it } from 'vitest';
import { suggestRequestName } from './requestFolder';
import { blankRequest } from '../request/draft';

describe('request filenames', () => {
  const filename = (name: string, url = '') => suggestRequestName({ name, method: 'GET', url });

  it('keeps custom names and strips private URL components from a default name', () => {
    expect(filename('-개인 요청')).toBe('-개인 요청');
    expect(
      filename(blankRequest().name, 'https://test:private@localhost:8443/a/b?q=private#private'),
    ).toBe('localhost-8443-a-b');
  });
  it('produces portable names for Windows devices, invalid characters, dots and controls', () => {
    expect(filename('CON.txt')).toBe('_CON.txt');
    expect(filename('com³')).toBe('_com³');
    expect(filename('...invoice<>/a\u0001')).toBe('invoice-a-');
    expect(filename('...')).toBe(blankRequest().name);
  });
  it('limits UTF-8 bytes without splitting a character and leaves room for sidecars and numbered copies', () => {
    const name = filename('주문📦'.repeat(64));
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(180);
    expect(name).not.toContain('�');
    expect('주문📦'.repeat(64).startsWith(name)).toBe(true);
  });
});

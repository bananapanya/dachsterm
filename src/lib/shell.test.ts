import { describe, expect, it } from 'vitest';
import { portableQuote } from './shell';

describe('portableQuote', () => {
  it('leaves plain paths as they are', () => {
    expect(portableQuote('/home/me/src-1.2')).toBe('/home/me/src-1.2');
  });

  it('quotes spaces, Hangul and shell characters', () => {
    expect(portableQuote('/tmp/my dir')).toBe("'/tmp/my dir'");
    expect(portableQuote('/tmp/한글')).toBe("'/tmp/한글'");
    expect(portableQuote('/tmp/$HOME "x"')).toBe(`'/tmp/$HOME "x"'`);
    expect(portableQuote('')).toBe("''");
  });

  it('puts quotes and backslashes outside the quotes, where fish reads them as POSIX does', () => {
    expect(portableQuote("/tmp/it's")).toBe("'/tmp/it'\\''s'");
    expect(portableQuote('/tmp/a\\\\b\\')).toBe("'/tmp/a'\\\\\\\\'b'\\\\");
    expect(portableQuote("'")).toBe("\\'");
  });
});

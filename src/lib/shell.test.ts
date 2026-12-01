import { describe, expect, it } from 'vitest';
import {
  cdLine,
  cmdQuote,
  localShell,
  portableQuote,
  powershellQuote,
  quotePath,
  startLine,
} from './shell';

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

describe('Windows shell quoting', () => {
  it('leaves a plain Windows path as it is in both shells', () => {
    expect(cmdQuote('C:\\Users\\me\\src')).toBe('C:\\Users\\me\\src');
    expect(powershellQuote('C:\\Users\\me\\src-1.2')).toBe('C:\\Users\\me\\src-1.2');
  });

  it('gives the command prompt double quotes around spaces and its own operators', () => {
    expect(cmdQuote('C:\\Program Files\\app')).toBe('"C:\\Program Files\\app"');
    expect(cmdQuote('C:\\a&b')).toBe('"C:\\a&b"');
    expect(cmdQuote('C:\\100%')).toBe('"C:\\100%"');
    expect(cmdQuote('C:\\한글 폴더')).toBe('"C:\\한글 폴더"');
    expect(cmdQuote('\\\\server\\share\\a b')).toBe('"\\\\server\\share\\a b"');
  });

  // Double quotes, which suit cmd, let PowerShell run `$()` once the user presses Enter.
  it('gives PowerShell single quotes, so nothing in a name is expanded or run', () => {
    expect(powershellQuote('C:\\Program Files\\app')).toBe("'C:\\Program Files\\app'");
    expect(powershellQuote('C:\\dl\\$(calc)')).toBe("'C:\\dl\\$(calc)'");
    expect(powershellQuote('C:\\dl\\a`$b $env:X')).toBe("'C:\\dl\\a`$b $env:X'");
    expect(powershellQuote('C:\\한글')).toBe("'C:\\한글'");
    // A straight or typographic quote would otherwise end the string early.
    expect(powershellQuote("C:\\it's")).toBe("'C:\\it''s'");
    expect(powershellQuote('C:\\\u2019x\u2018')).toBe("'C:\\\u2019\u2019x\u2018\u2018'");
  });
});

describe('the shell of a local tab', () => {
  it('is read from the target and the system', () => {
    expect(localShell({ id: 'pwsh', kind: 'shell' }, false)).toBe('powershell');
    expect(localShell({ id: 'powershell', kind: 'shell' }, false)).toBe('powershell');
    expect(localShell({ id: 'cmd', kind: 'shell' }, false)).toBe('cmd');
    expect(localShell({ id: 'wsl:Ubuntu', kind: 'wsl' }, false)).toBe('wsl');
    expect(localShell({ id: 'default-shell', kind: 'shell' }, true)).toBe('posix');
  });

  it('decides how a path of its files is written', () => {
    expect(quotePath('cmd', 'C:\\my dir')).toBe('"C:\\my dir"');
    expect(quotePath('powershell', 'C:\\my dir')).toBe("'C:\\my dir'");
    // A WSL panel already shows Linux paths, and the shell there may be fish.
    expect(quotePath('wsl', '/home/me/a\\b')).toBe("'/home/me/a'\\\\'b'");
    expect(quotePath('posix', "/Users/me/it's here")).toBe("'/Users/me/it'\\''s here'");
    expect(quotePath('posix', '/srv/app')).toBe('/srv/app');
  });
});

describe('lines typed at a first prompt', () => {
  it('goes to a folder with quoting fish reads like Bash and Zsh', () => {
    expect(cdLine('/srv/app')).toBe('cd /srv/app');
    expect(cdLine('/tmp/fx/공백 있는 폴더')).toBe("cd '/tmp/fx/공백 있는 폴더'");
    expect(cdLine('/tmp/fx/$HOME')).toBe("cd '/tmp/fx/$HOME'");
    // POSIX quoting kept these inside the quotes, where fish reads `\\\\` as one backslash and
    // a closing `\\'` as a quote: the `cd` went to another folder or failed.
    expect(cdLine('/tmp/fx/two\\\\bs')).toBe("cd '/tmp/fx/two'\\\\\\\\'bs'");
    expect(cdLine('/tmp/fx/end\\')).toBe("cd '/tmp/fx/end'\\\\");
  });

  it('starts a command in a folder with the same quoting', () => {
    expect(startLine({ folder: '/srv/end\\', command: 'cli' })).toBe("cd '/srv/end'\\\\ && cli");
    expect(startLine({ folder: '', command: 'cli' })).toBe('cli');
  });
});

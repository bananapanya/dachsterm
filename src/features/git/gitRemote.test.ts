import { describe, expect, it, vi } from 'vitest';
import { tr } from '../../lib/i18n';
import {
  childFolder,
  cloneFolderName,
  cloneLine,
  folderNameProblem,
  hasSecret,
  publishLine,
  publishPlan,
  remotesItem,
  syncItem,
  syncLine,
  terminalWord,
  urlProblem,
} from './gitRemote';

const secret = () => tr('native.gitRemote.urlSecret');

describe('remote URLs', () => {
  it('keeps URLs that name a user only, and local paths', () => {
    for (const url of [
      'https://github.com/o/r.git',
      'https://org@dev.azure.com/org/p/_git/r',
      'ssh://git@host:2222/srv/r.git',
      'git@github.com:o/r.git',
      'host:r.git',
      '/srv/git/r.git',
      '../r.git',
      'C:\\repos\\a@b',
      'C:/repos/r.git',
      'file:///srv/r.git',
      '/srv/my repos/r.git',
      'persistent-https::https://host/r.git',
      'https://user%40mail.com@host/r.git',
    ])
      expect(urlProblem(url), url).toBeNull();
  });

  it('refuses a password or a token, wherever the URL puts it', () => {
    for (const url of [
      'https://u:pa55@host/r.git',
      'https://u%3Apw@host/r',
      'https://ghp_abcdefghijklmnopqrstuvwxyz0123456789@github.com/o/r.git',
      'https://glpat-xxxxxxxxxxxxxxxxxxxx@gitlab.com/o/r.git',
      'https://a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6@host/r',
      'https://x-access-token:tok@github.com/o/r',
      'ssh://git:pw@host/r.git',
      'user:pw@host:path/r.git',
      'persistent-https::https://u:p@host/r',
    ]) {
      expect(hasSecret(url), url).toBe(true);
      expect(urlProblem(url), url).toBe(secret());
    }
  });

  it('refuses options, command transports and broken text', () => {
    expect(urlProblem('--upload-pack=touch x')).toBe(tr('native.gitRemote.urlOption'));
    expect(urlProblem('ext::sh -c touch% /tmp/x')).toBe(
      tr('native.gitRemote.urlTransport', { transport: 'ext' }),
    );
    expect(urlProblem('FD::17')).toBe(tr('native.gitRemote.urlTransport', { transport: 'FD' }));
    for (const url of ['', ' https://h/r', 'https://h/r ', 'https://h/r\n', 'a\u0007b'])
      expect(urlProblem(url), JSON.stringify(url)).toBe(tr('native.gitRemote.urlInvalid'));
  });
});

describe('words typed in a shell', () => {
  it('leaves plain names alone in every shell', () => {
    for (const shell of ['posix', 'wsl', 'powershell', 'cmd'] as const)
      expect(terminalWord(shell, 'feat/x-1')).toBe('feat/x-1');
  });

  it('quotes the rest for the shell that reads it, or refuses what it cannot pass on', () => {
    expect(terminalWord('posix', "it's & $x")).toBe("'it'\\''s & $x'");
    expect(terminalWord('wsl', 'a b')).toBe("'a b'");
    expect(terminalWord('powershell', "it's $x")).toBe("'it''s $x'");
    expect(terminalWord('powershell', 'a"b')).toBeNull();
    expect(terminalWord('cmd', 'a&b|c')).toBe('"a&b|c"');
    for (const word of ['%PATH%', 'a!b', 'a"b']) expect(terminalWord('cmd', word)).toBeNull();
    expect(terminalWord('posix', 'a\nb')).toBeNull();
    expect(terminalWord('posix', '')).toBeNull();
  });
});

describe('publish, sync and clone lines', () => {
  it('publishes a branch to a remote with -u', () => {
    expect(publishLine('posix', 'origin', 'feat/x')).toBe('git push -u origin feat/x');
    expect(publishLine('posix', 'origin', '기능$1')).toBe("git push -u origin '기능$1'");
    expect(publishLine('powershell', 'origin', 'a&b')).toBe("git push -u origin 'a&b'");
    expect(publishLine('cmd', 'origin', 'a&b')).toBe('git push -u origin "a&b"');
    expect(publishLine('cmd', 'origin', '50%')).toBeNull();
  });

  it('pushes only after the pull worked, in each shell', () => {
    expect(syncLine('posix')).toBe('git pull && git push');
    expect(syncLine('wsl')).toBe('git pull && git push');
    expect(syncLine('cmd')).toBe('git pull && git push');
    // Windows PowerShell 5.1 has no `&&`.
    expect(syncLine('powershell')).toBe('git pull; if ($?) { git push }');
  });

  it('decides what push does on a branch without an upstream', () => {
    expect(publishPlan('posix', 'feat', [])).toEqual({ kind: 'noRemote', branch: 'feat' });
    expect(publishPlan('posix', 'feat', ['up'])).toEqual({
      kind: 'publish',
      command: 'git push -u up feat',
    });
    expect(publishPlan('posix', 'feat', ['backup', 'origin', 'up'])).toEqual({
      kind: 'choose',
      branch: 'feat',
      choices: [
        { remote: 'origin', command: 'git push -u origin feat' },
        { remote: 'backup', command: 'git push -u backup feat' },
        { remote: 'up', command: 'git push -u up feat' },
      ],
    });
    expect(publishPlan('cmd', '100%', ['origin'])).toEqual({ kind: 'unsafe' });
  });

  it('clones into an absolute folder, named after the URL until typed over', () => {
    expect(cloneFolderName('https://github.com/o/r.git')).toBe('r');
    expect(cloneFolderName('git@github.com:o/my-app.git/')).toBe('my-app');
    expect(cloneFolderName('host:r.git')).toBe('r');
    expect(cloneFolderName('C:\\repos\\tool')).toBe('tool');
    expect(childFolder('/srv/work/', 'r')).toBe('/srv/work/r');
    expect(childFolder('C:/Users/me', 'r')).toBe('C:/Users/me/r');
    expect(cloneLine('posix', 'git@h:o/r.git', '/srv/work/r')).toBe(
      'git clone git@h:o/r.git /srv/work/r',
    );
    expect(cloneLine('posix', 'https://h/r', "/srv/it's/r")).toBe(
      "git clone https://h/r '/srv/it'\\''s/r'",
    );
    expect(cloneLine('powershell', 'git@h:o/r.git', 'C:/Users/me/r')).toBe(
      "git clone 'git@h:o/r.git' C:/Users/me/r",
    );
    expect(cloneLine('cmd', 'https://h/r', 'C:/Users/me/r')).toBe(
      'git clone "https://h/r" "C:/Users/me/r"',
    );
    expect(cloneLine('cmd', 'https://h/a%20b', 'C:/r')).toBeNull();
  });

  it('accepts a plain folder name only', () => {
    expect(folderNameProblem('app')).toBeNull();
    expect(folderNameProblem('내 앱')).toBeNull();
    for (const name of ['', '.', '..', '-x', 'a/b', 'a\\b', 'a:b', 'a*b', 'a\tb'])
      expect(folderNameProblem(name), name).toBe(tr('git.gitRemote.folderNameInvalid'));
  });
});

describe('menu items', () => {
  it('offers sync only with an upstream, and says why not', () => {
    const sync = vi.fn();
    const without = syncItem({ branch: 'feat', upstream: null }, sync);
    expect(without.disabled).toBe(true);
    expect(without.hint).toBe(tr('git.gitRemote.syncNeedsUpstream'));
    const tracked = syncItem({ branch: 'main', upstream: 'origin/main' }, sync);
    expect(tracked.disabled).toBe(false);
    tracked.run();
    expect(sync).toHaveBeenCalledOnce();
  });

  it('opens remote management', () => {
    const ask = vi.fn();
    const item = remotesItem(ask);
    expect(item.label).toBe(tr('git.gitRemote.manage'));
    item.run();
    expect(ask).toHaveBeenCalledWith({ kind: 'remotes' });
  });
});

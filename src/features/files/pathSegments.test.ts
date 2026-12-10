import { describe, expect, it } from 'vitest';
import { driveLabel, foldCount, joinPath, pathSegments, separatorOf } from './pathSegments';

describe('pathSegments', () => {
  it('splits a POSIX path from its root', () => {
    expect(pathSegments('/home/me/src')).toEqual([
      { label: '/', path: '/' },
      { label: 'home', path: '/home' },
      { label: 'me', path: '/home/me' },
      { label: 'src', path: '/home/me/src' },
    ]);
    expect(pathSegments('/')).toEqual([{ label: '/', path: '/' }]);
  });

  it('keeps a backslash that is part of a POSIX name', () => {
    expect(pathSegments('/srv/a\\b').map((s) => s.label)).toEqual(['/', 'srv', 'a\\b']);
  });

  it('splits a Windows drive path with its own separator', () => {
    expect(pathSegments('C:\\Users\\me')).toEqual([
      { label: 'C:', path: 'C:\\' },
      { label: 'Users', path: 'C:\\Users' },
      { label: 'me', path: 'C:\\Users\\me' },
    ]);
    expect(pathSegments('d:/work')).toEqual([
      { label: 'D:', path: 'd:/' },
      { label: 'work', path: 'd:/work' },
    ]);
    expect(pathSegments('C:\\')).toEqual([{ label: 'C:', path: 'C:\\' }]);
  });

  it('takes a network share as one root', () => {
    expect(pathSegments('\\\\nas\\share\\docs')).toEqual([
      { label: '\\\\nas\\share', path: '\\\\nas\\share\\' },
      { label: 'docs', path: '\\\\nas\\share\\docs' },
    ]);
  });

  it('reads the SFTP form of a Windows server as POSIX', () => {
    expect(pathSegments('/C:/Users').map((s) => s.path)).toEqual(['/', '/C:', '/C:/Users']);
  });

  it('keeps an NFD Hangul name as the server wrote it', () => {
    const nfd = '/tmp/한글'.normalize('NFD');
    expect(pathSegments(nfd).at(-1)).toEqual({ label: '한글'.normalize('NFD'), path: nfd });
  });

  it('shows a relative path and nothing for none', () => {
    expect(pathSegments('.')).toEqual([{ label: '.', path: '.' }]);
    expect(pathSegments('')).toEqual([]);
  });
});

describe('joinPath', () => {
  it('uses the separator the folder already uses', () => {
    expect(joinPath('/home', 'me')).toBe('/home/me');
    expect(joinPath('/', 'etc')).toBe('/etc');
    expect(joinPath('C:\\Users', 'me')).toBe('C:\\Users\\me');
    expect(joinPath('C:/Users', 'me')).toBe('C:/Users/me');
    expect(joinPath('C:\\', 'Users')).toBe('C:\\Users');
    expect(separatorOf('/srv/a\\b')).toBe('/');
  });
});

describe('foldCount', () => {
  it('folds nothing when every segment fits', () => {
    expect(foldCount([10, 20, 30], 60, 8)).toBe(0);
  });

  it('folds leading segments into the ellipsis', () => {
    // 8 + 30 + 20 = 58 fits in 59, and adding 10 more does not.
    expect(foldCount([10, 20, 30], 59, 8)).toBe(1);
    expect(foldCount([10, 20, 30], 40, 8)).toBe(2);
  });

  it('always keeps the last segment', () => {
    expect(foldCount([10, 20, 300], 40, 8)).toBe(2);
    expect(foldCount([300], 40, 8)).toBe(0);
  });
});

describe('driveLabel', () => {
  it('names a drive by its letter and a Mac volume by its name', () => {
    expect(driveLabel('C:\\')).toBe('C:');
    expect(driveLabel('d:\\')).toBe('D:');
    expect(driveLabel('/Volumes/USB 1')).toBe('USB 1');
    expect(driveLabel('/')).toBe('/');
    expect(driveLabel('/mnt/c')).toBe('/mnt/c');
  });
});

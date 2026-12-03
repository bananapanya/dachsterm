import { describe, expect, it } from 'vitest';
import type { FileEntry } from './fileList';
import {
  cleanInput,
  completionSeparator,
  findEntry,
  rankCandidates,
  splitInput,
  splitLast,
  tabCompletion,
  toAbsolute,
  wantsHome,
} from './pathCompletion';

const entry = (name: string, directory = false, hidden?: boolean): FileEntry => ({
  name,
  directory,
  symlink: false,
  size: null,
  modified: null,
  permissions: null,
  hidden,
});
const names = (entries: FileEntry[]) => entries.map((e) => e.name);

describe('cleanInput', () => {
  it('drops spaces and the quotes a copied path brings', () => {
    expect(cleanInput('  "/home/me/my file"  ', 'posix')).toBe('/home/me/my file');
    expect(cleanInput("'/tmp/a'", 'posix')).toBe('/tmp/a');
    expect(cleanInput('"C:\\Program Files', 'windows')).toBe('C:\\Program Files');
  });

  it('reads file addresses', () => {
    expect(cleanInput('file:///Users/me/%ED%95%9C%EA%B8%80', 'posix')).toBe('/Users/me/한글');
    expect(cleanInput('file:///C:/Users/me', 'windows')).toBe('C:/Users/me');
    expect(cleanInput('file://localhost/etc', 'posix')).toBe('/etc');
    expect(cleanInput('file://nas/share/a%20b', 'windows')).toBe('\\\\nas\\share\\a b');
    expect(cleanInput('file:///tmp/100%', 'posix')).toBe('/tmp/100%');
  });

  it('turns the Windows forms of a WSL folder into its POSIX path', () => {
    expect(cleanInput('\\\\wsl$\\Ubuntu\\home\\me', 'wsl')).toBe('/home/me');
    expect(cleanInput('\\\\wsl.localhost\\Ubuntu-24.04', 'wsl')).toBe('/');
    expect(cleanInput('C:\\Users\\me', 'wsl')).toBe('/mnt/c/Users/me');
    expect(cleanInput('D:', 'wsl')).toBe('/mnt/d/');
    expect(cleanInput('/home/me', 'wsl')).toBe('/home/me');
  });

  it('leaves environment variables alone', () => {
    expect(cleanInput('$HOME/src', 'posix')).toBe('$HOME/src');
  });
});

describe('toAbsolute', () => {
  it('expands the home folder', () => {
    expect(wantsHome('~')).toBe(true);
    expect(wantsHome('~/src')).toBe(true);
    expect(wantsHome('~root')).toBe(false);
    expect(toAbsolute('~', 'posix', '/tmp', '/home/me')).toBe('/home/me');
    expect(toAbsolute('~/src', 'posix', '/tmp', '/home/me')).toBe('/home/me/src');
    expect(toAbsolute('~\\src', 'windows', 'C:\\', 'C:\\Users\\me')).toBe('C:\\Users\\me\\src');
  });

  it('takes a relative path inside the folder on screen', () => {
    expect(toAbsolute('src', 'posix', '/home/me', undefined)).toBe('/home/me/src');
    expect(toAbsolute('', 'posix', '/home/me')).toBe('/home/me');
    expect(toAbsolute('Users', 'windows', 'C:\\')).toBe('C:\\Users');
  });

  it('keeps absolute paths and completes a bare drive', () => {
    expect(toAbsolute('/etc', 'posix', '/home')).toBe('/etc');
    expect(toAbsolute('D:\\x', 'windows', 'C:\\')).toBe('D:\\x');
    expect(toAbsolute('\\\\nas\\share', 'windows', 'C:\\')).toBe('\\\\nas\\share');
    expect(toAbsolute('d:', 'windows', 'C:\\')).toBe('d:\\');
    // A server has no drives: this is a name in the folder on screen.
    expect(toAbsolute('C:', 'posix', '/home')).toBe('/home/C:');
  });
});

describe('splitInput', () => {
  it('splits at the last separator', () => {
    expect(splitInput('/home/me/sr', 'posix')).toEqual({ head: '/home/me/', partial: 'sr' });
    expect(splitInput('/home/', 'posix')).toEqual({ head: '/home/', partial: '' });
    expect(splitInput('C:\\Users\\m', 'windows')).toEqual({ head: 'C:\\Users\\', partial: 'm' });
    expect(splitInput('C:/Users\\m', 'windows')).toEqual({ head: 'C:/Users\\', partial: 'm' });
    expect(splitInput('/srv/a\\b', 'posix')).toEqual({ head: '/srv/', partial: 'a\\b' });
    expect(splitInput('~', 'posix')).toBeNull();
  });

  it('gives a completed folder the separator already typed', () => {
    expect(completionSeparator('C:\\Users\\', 'windows')).toBe('\\');
    expect(completionSeparator('C:/Users/', 'windows')).toBe('/');
    expect(completionSeparator('/srv/a\\', 'posix')).toBe('/');
  });
});

describe('rankCandidates', () => {
  const entries = [
    entry('notes.txt'),
    entry('Node', true),
    entry('docs', true),
    entry('.config', true),
    entry('annotate'),
    entry('nothing'),
  ];

  it('puts prefix matches first, folders first, ignoring case', () => {
    expect(names(rankCandidates(entries, 'no'))).toEqual([
      'Node',
      'notes.txt',
      'nothing',
      'annotate',
    ]);
    expect(names(rankCandidates(entries, 'NOT'))).toEqual(['notes.txt', 'nothing', 'annotate']);
  });

  it('shows hidden entries only once a dot is typed', () => {
    expect(names(rankCandidates(entries, ''))).not.toContain('.config');
    expect(names(rankCandidates(entries, '.c'))).toEqual(['.config']);
    expect(names(rankCandidates([entry('Thumbs', false, true)], ''))).toEqual([]);
  });

  it('matches an NFD name with NFC typing', () => {
    const nfd = entry('한글문서'.normalize('NFD'), true);
    expect(rankCandidates([nfd], '한글')).toEqual([nfd]);
  });

  it('stops at the limit', () => {
    const many = Array.from({ length: 80 }, (_, i) => entry(`f${i}`));
    expect(rankCandidates(many, 'f')).toHaveLength(50);
  });
});

describe('tabCompletion', () => {
  it('takes the only candidate whole', () => {
    const only = entry('src', true);
    expect(tabCompletion([only], 's')).toEqual({ name: 'src', entry: only });
  });

  it('extends to the start the prefix matches share', () => {
    const found = tabCompletion(
      [entry('report-2025.txt'), entry('Report-2026.txt'), entry('xreport')],
      're',
    );
    expect(found).toEqual({ name: 'report-202' });
  });

  it('adds nothing when the shared start is already typed', () => {
    expect(tabCompletion([entry('ab'), entry('ac')], 'a')).toBeNull();
    expect(tabCompletion([entry('xab'), entry('yab')], 'ab')).toBeNull();
  });
});

describe('splitLast', () => {
  it('finds the folder and the name', () => {
    expect(splitLast('/home/me/a.txt')).toEqual({ folder: '/home/me', name: 'a.txt' });
    expect(splitLast('/a.txt')).toEqual({ folder: '/', name: 'a.txt' });
    expect(splitLast('C:\\a.txt')).toEqual({ folder: 'C:\\', name: 'a.txt' });
    expect(splitLast('C:\\Users\\me')).toEqual({ folder: 'C:\\Users', name: 'me' });
    expect(splitLast('\\\\nas\\share\\x')).toEqual({ folder: '\\\\nas\\share', name: 'x' });
  });

  it('has nothing for a root, a trailing separator, or dot names', () => {
    expect(splitLast('/')).toBeNull();
    expect(splitLast('/home/')).toBeNull();
    expect(splitLast('/home/..')).toBeNull();
    expect(splitLast('\\\\nas\\share')).toBeNull();
  });

  it('finds an NFD entry by its NFC name', () => {
    const nfd = entry('한글.txt'.normalize('NFD'));
    expect(findEntry([entry('other'), nfd], '한글.txt')).toBe(nfd);
  });
});

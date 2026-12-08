import { describe, expect, it } from 'vitest';
import type { DiffFile } from './gitDiff';
import { editedFile, editedWithin, isCommitHash } from './sessionScope';

const file = (path: string, oldPath: string | null = null): DiffFile => ({
  path,
  oldPath,
  change: oldPath ? 'renamed' : 'modified',
  added: 1,
  removed: 0,
  binary: false,
  readable: true,
});

describe("a session's edited files in a repository", () => {
  it('matches Windows paths without case and with either separator', () => {
    const edited = editedWithin(
      [
        'E:\\Work\\App\\src\\Main.ts',
        'e:/work/app/README.md',
        '/e/Work/app/docs/a.md',
        'E:\\Work\\app-other\\x.ts',
        'E:\\Work\\app',
        'C:\\Users\\me\\notes.txt',
      ],
      'E:/Work/app',
      'E:\\Work\\app',
      'windows',
    );
    expect([...edited]).toEqual(['src/main.ts', 'readme.md', 'docs/a.md']);
    expect(editedFile(file('src/MAIN.ts'), edited, 'windows')).toBe(true);
    expect(editedFile(file('src/other.ts'), edited, 'windows')).toBe(false);
  });

  it('tells case apart on POSIX machines and reads relative paths against the folder', () => {
    const edited = editedWithin(
      ['/srv/app/src/Main.ts', 'lib/./util.ts', '../app/test/../b.ts', '/srv/apple/x.ts'],
      '/srv/app/',
      '/srv/app',
      'posix',
    );
    expect([...edited]).toEqual(['src/Main.ts', 'lib/util.ts', 'b.ts']);
    expect(editedFile(file('src/main.ts'), edited, 'posix')).toBe(false);
    expect(editedFile(file('src/Main.ts'), edited, 'posix')).toBe(true);
  });

  it('matches a decomposed Hangul name with the composed one Git gives', () => {
    const edited = editedWithin(['/w/메모.md'.normalize('NFD')], '/w', '/w', 'posix');
    expect(editedFile(file('메모.md'.normalize('NFC')), edited, 'posix')).toBe(true);
  });

  it('keeps a renamed file the session edited under either name', () => {
    const edited = editedWithin(['/w/old.ts'], '/w', '/w', 'posix');
    expect(editedFile(file('new.ts', 'old.ts'), edited, 'posix')).toBe(true);
  });

  it('reads a repository in a worktree beside the session folder', () => {
    const edited = editedWithin(
      ['/w/app-fix/a.ts', '/w/app/a.ts'],
      '/w/app-fix',
      '/w/app',
      'posix',
    );
    expect([...edited]).toEqual(['a.ts']);
  });
});

describe('a session start commit', () => {
  it('is 40 lower-case hex digits only', () => {
    expect(isCommitHash('0123456789abcdef0123456789abcdef01234567')).toBe(true);
    expect(isCommitHash('0123456789ABCDEF0123456789abcdef01234567')).toBe(false);
    expect(isCommitHash('0123456789abcdef')).toBe(false);
    expect(isCommitHash('a'.repeat(64))).toBe(false);
  });
});

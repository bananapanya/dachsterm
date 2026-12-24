import { describe, expect, it } from 'vitest';
import { setLocale } from '../../lib/i18n';
import { modifiedText, nameParts, rowTooltip } from './nameParts';

const parts = (name: string) => {
  const { stem, extension } = nameParts(name);
  return [stem, extension];
};

describe('nameParts', () => {
  it('keeps the extension apart from the part that may be cut', () => {
    expect(parts('report-2026-final.xlsx')).toEqual(['report-2026-final', '.xlsx']);
    expect(parts('v1.2.3.zip')).toEqual(['v1.2.3', '.zip']);
    expect(parts('보고서 최종.hwp')).toEqual(['보고서 최종', '.hwp']);
    expect(parts('보고서.hwp'.normalize('NFD'))).toEqual(['보고서'.normalize('NFD'), '.hwp']);
  });

  it('keeps .tar with the extension after it', () => {
    expect(parts('backup.tar.gz')).toEqual(['backup', '.tar.gz']);
    expect(parts('BACKUP.TAR.BZ2')).toEqual(['BACKUP', '.TAR.BZ2']);
    expect(parts('site.2026.tar.zst')).toEqual(['site.2026', '.tar.zst']);
    expect(parts('backup.tar')).toEqual(['backup', '.tar']);
    // A hidden file named `.tar` is not an archive of nothing.
    expect(parts('.tar.gz')).toEqual(['.tar', '.gz']);
  });

  it('takes leading dots as the name', () => {
    expect(parts('.gitignore')).toEqual(['.gitignore', '']);
    expect(parts('..data')).toEqual(['..data', '']);
    expect(parts('.env.local')).toEqual(['.env', '.local']);
    expect(parts('.')).toEqual(['.', '']);
    expect(parts('..')).toEqual(['..', '']);
  });

  it('finds no extension in a name without one', () => {
    expect(parts('README')).toEqual(['README', '']);
    expect(parts('name.')).toEqual(['name.', '']);
    expect(parts('')).toEqual(['', '']);
    // A dot inside a sentence or a long tail is not a file type.
    expect(parts('1. first draft')).toEqual(['1. first draft', '']);
    expect(parts('release.candidate-for-the-next-version')).toEqual([
      'release.candidate-for-the-next-version',
      '',
    ]);
  });

  it('joins back to the name', () => {
    for (const name of ['a.b', '.a.b', 'a.tar.gz', 'a b .txt', 'x..y', 'a.']) {
      const { stem, extension } = nameParts(name);
      expect(stem + extension).toBe(name);
    }
  });
});

describe('modifiedText', () => {
  it('writes the local time with one width', () => {
    const time = new Date(2026, 2, 4, 15, 7, 9).getTime() / 1000;
    expect(modifiedText(time)).toBe('2026-03-04 15:07');
  });

  it('is empty without a time', () => {
    expect(modifiedText(null)).toBe('');
    expect(modifiedText(Number.NaN)).toBe('');
  });
});

describe('rowTooltip', () => {
  const file = {
    label: 'report-2026-final.xlsx',
    directory: false,
    symlink: false,
    size: 2048,
    modified: 1_700_000_000,
    permissions: 0o100644,
  };
  const when = (ms: number) => `t${ms}`;

  it('writes the time as the display language does', () => {
    const time = new Date(file.modified * 1000);
    try {
      for (const locale of ['ko', 'en'] as const) {
        setLocale(locale);
        expect(rowTooltip(file)).toContain(time.toLocaleString(locale));
      }
    } finally {
      setLocale('ko');
    }
    expect(rowTooltip({ ...file, modified: Number.NaN })).not.toContain('Invalid');
  });

  it('has the whole name, the size and the time of the last change', () => {
    expect(rowTooltip(file, when)).toBe(
      'report-2026-final.xlsx\n2.0 KB · t1700000000000 · 권한 644',
    );
  });

  it('leaves out what is not known, and a folder has no size', () => {
    expect(rowTooltip({ ...file, permissions: null }, when)).toBe(
      'report-2026-final.xlsx\n2.0 KB · t1700000000000',
    );
    expect(rowTooltip({ ...file, label: 'src', directory: true, size: 4096 }, when)).toBe(
      'src\nt1700000000000 · 권한 644',
    );
    expect(
      rowTooltip({ ...file, size: null, modified: null, permissions: null, symlink: true }, when),
    ).toBe('report-2026-final.xlsx ↗');
  });
});

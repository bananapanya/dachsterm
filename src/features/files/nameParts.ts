import { formatBytes } from '../../lib/formatBytes';
import { tr, getLocale } from '../../lib/i18n';
import type { FileEntry } from './fileList';

/** A longer tail than this, the dot included, reads as part of the name and not as a type. */
const longestExtension = 12;

/**
 * A file name as the part a narrow row may cut short and the extension it keeps whole:
 * `report-2026-final.xlsx` is `report-2026-final` and `.xlsx`. Joined, they are the name again.
 * Leading dots belong to the name (`.gitignore` has no extension), and a `.tar` before the last
 * extension stays with it (`backup.tar.gz`).
 */
export function nameParts(name: string): { stem: string; extension: string } {
  const whole = { stem: name, extension: '' };
  const dot = name.lastIndexOf('.');
  // Only dots before it: a hidden file's own name.
  if (dot < 0 || /^\.*$/.test(name.slice(0, dot))) return whole;
  const last = name.slice(dot);
  if (last.length < 2 || last.length > longestExtension || /\s/.test(last)) return whole;
  const before = name.slice(0, dot);
  const tar = /[^.]\.tar$/i.test(before) ? before.length - 4 : dot;
  return { stem: name.slice(0, tar), extension: name.slice(tar) };
}

const pad = (value: number) => String(value).padStart(2, '0');

/** `2026-03-04 15:07` in this computer's zone: one width for every row of the column. */
export function modifiedText(seconds: number | null) {
  if (seconds === null) return '';
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const formats = new Map<string, Intl.DateTimeFormat>();
/**
 * What `toLocaleString` says, from a formatter kept per language. WebKit builds a new one for each
 * `toLocaleString` call, which took 150ms for the tooltips of 5,000 rows.
 */
function localTime(ms: number) {
  const locale = getLocale();
  let format = formats.get(locale);
  if (!format) {
    const numeric = 'numeric' as const;
    format = new Intl.DateTimeFormat(locale, {
      ...{ year: numeric, month: numeric, day: numeric },
      ...{ hour: numeric, minute: numeric, second: numeric },
    });
    formats.set(locale, format);
  }
  const date = new Date(ms);
  // The formatter throws where `toLocaleString` says the date is invalid.
  return Number.isNaN(date.getTime()) ? '' : format.format(date);
}

type Described = Pick<FileEntry, 'directory' | 'symlink' | 'size' | 'modified' | 'permissions'> & {
  label: string;
};

/**
 * A row's tooltip: the whole name, which the row may have cut short, and under it what is known
 * of the size, the time of the last change and the permissions.
 */
export function rowTooltip(row: Described, when = localTime) {
  const details = [
    row.directory || row.size === null ? '' : formatBytes(row.size),
    row.modified === null ? '' : when(row.modified * 1000),
    row.permissions === null
      ? ''
      : tr('sftp.nameParts.permissions', { mode: row.permissions.toString(8).slice(-3) }),
  ].filter(Boolean);
  return [`${row.label}${row.symlink ? ' ↗' : ''}`, details.join(' · ')].filter(Boolean).join('\n');
}

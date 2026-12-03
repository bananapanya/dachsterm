import type { FileEntry } from './fileList';
import { isWindowsPath, joinPath, type PathFlavor } from './pathSegments';

/** Names compare in NFC: a Mac lists Hangul names in NFD, and typing gives NFC. */
const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase();

/** A path for this computer from a `file://` address, or null when it is not one. */
function fromFileUrl(text: string, flavor: PathFlavor) {
  const match = /^file:\/\/([^/]*)(\/.*)?$/i.exec(text);
  if (!match) return null;
  let rest = match[2] ?? '/';
  try {
    rest = decodeURIComponent(rest);
  } catch {
    // A stray `%` is part of the name, as the address was written.
  }
  const host = match[1].toLowerCase();
  if (host && host !== 'localhost') return `\\\\${match[1]}${rest.replace(/\//g, '\\')}`;
  // `file:///C:/Users` is a drive path on Windows.
  if (flavor !== 'posix' && /^\/[A-Za-z]:(\/|$)/.test(rest)) return rest.slice(1);
  return rest;
}

/** The POSIX path inside WSL for a pasted Windows form of it, or the text unchanged. */
function intoWsl(path: string) {
  const share = /^\\\\wsl(?:\$|\.localhost)\\[^\\]+(\\.*)?$/i.exec(path);
  if (share) return (share[1] ?? '\\').replace(/\\/g, '/');
  const drive = /^([A-Za-z]):(?:[\\/](.*))?$/.exec(path);
  if (drive) return `/mnt/${drive[1].toLowerCase()}/${(drive[2] ?? '').replace(/\\/g, '/')}`;
  return path;
}

/**
 * What the user meant by what they typed or pasted: surrounding spaces and quotes go, a `file://`
 * address becomes its path, and inside WSL a Windows path becomes the same folder's POSIX path.
 * Environment variables stay as they are.
 */
export function cleanInput(raw: string, flavor: PathFlavor) {
  let text = raw.trim();
  const quote = text[0];
  if (quote === '"' || quote === "'") {
    text = text.slice(1);
    if (text.endsWith(quote)) text = text.slice(0, -1);
  }
  text = fromFileUrl(text, flavor) ?? text;
  return flavor === 'wsl' ? intoWsl(text) : text;
}

const absolute = (path: string, flavor: PathFlavor) =>
  path.startsWith('/') || (flavor === 'windows' && isWindowsPath(path));

/** Whether this cleaned input needs the home folder (`~` or `~/…`). `~user` is not supported. */
export const wantsHome = (path: string) => /^~(?:[\\/]|$)/.test(path);

/**
 * The absolute path for a cleaned input. `~` is the home folder, and a relative path is taken
 * inside the folder on screen. Nothing else, `..` included, is resolved here.
 */
export function toAbsolute(path: string, flavor: PathFlavor, current: string, home?: string) {
  if (home !== undefined && wantsHome(path)) {
    const rest = path.slice(2);
    return rest ? joinPath(home, rest) : home;
  }
  if (!path) return current;
  if (flavor === 'windows' && /^[A-Za-z]:$/.test(path)) return `${path}\\`;
  return absolute(path, flavor) ? path : joinPath(current, path);
}

/**
 * The typed text split at its last separator: the folder part to list, and the name part being
 * typed. Null when there is no folder part yet.
 */
export function splitInput(text: string, flavor: PathFlavor) {
  const at =
    flavor === 'posix'
      ? text.lastIndexOf('/')
      : Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
  if (at < 0) return null;
  return { head: text.slice(0, at + 1), partial: text.slice(at + 1) };
}

/** The separator a completed folder gets: the one the typed folder part ends with. */
export const completionSeparator = (head: string, flavor: PathFlavor) =>
  flavor !== 'posix' && head.endsWith('\\') ? '\\' : '/';

/**
 * Entries whose name starts with what is typed, then those that contain it, folders first within
 * each, and at most `limit`. Case does not matter. Hidden entries appear only once a `.` is typed.
 */
export function rankCandidates<T extends FileEntry>(
  entries: readonly T[],
  partial: string,
  limit = 50,
) {
  const wanted = fold(partial);
  const hidden = partial.startsWith('.');
  return entries
    .filter((e) => hidden || !(e.hidden ?? e.name.startsWith('.')))
    .map((entry) => {
      const name = fold(entry.name);
      return { entry, name, rank: name.startsWith(wanted) ? 0 : name.includes(wanted) ? 1 : 2 };
    })
    .filter((c) => c.rank < 2)
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        Number(b.entry.directory) - Number(a.entry.directory) ||
        a.name.localeCompare(b.name),
    )
    .slice(0, limit)
    .map((c) => c.entry);
}

/**
 * What `Tab` puts in place of the typed name when no candidate is chosen: the only candidate, or
 * the start every name beginning with the typed text shares. Null when that adds nothing.
 */
export function tabCompletion<T extends FileEntry>(candidates: readonly T[], partial: string) {
  if (candidates.length === 1) return { name: candidates[0].name, entry: candidates[0] };
  const wanted = fold(partial);
  const names = candidates
    .map((c) => c.name.normalize('NFC'))
    .filter((n) => fold(n).startsWith(wanted));
  if (!names.length) return null;
  let length = names[0].length;
  for (const name of names.slice(1)) {
    let i = 0;
    while (i < length && i < name.length && fold(name[i]) === fold(names[0][i])) i++;
    length = i;
  }
  return length > partial.normalize('NFC').length ? { name: names[0].slice(0, length) } : null;
}

/** The folder a path is in and its last name, or null for a root or a path ending in `.`/`..`. */
export function splitLast(path: string) {
  const at = isWindowsPath(path)
    ? Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
    : path.lastIndexOf('/');
  const name = path.slice(at + 1);
  if (at < 0 || !name || name === '.' || name === '..') return null;
  const folder = path.slice(0, at);
  // The root keeps its separator: `/`, `C:\`.
  const parent = !folder || /^[A-Za-z]:$/.test(folder) ? path.slice(0, at + 1) : folder;
  if (/^\\\\[^\\/]+$/.test(parent)) return null;
  return { folder: parent, name };
}

/** The entry of a listing with this name, exact first, then in NFC as a Mac compares names. */
export function findEntry<T extends FileEntry>(entries: readonly T[], name: string) {
  const nfc = name.normalize('NFC');
  return (
    entries.find((e) => e.name === name) ?? entries.find((e) => e.name.normalize('NFC') === nfc)
  );
}

/**
 * How a place writes its paths. A server is POSIX even when it runs Windows, whose SFTP paths look
 * like `/C:/Users`. `windows` is this PC on Windows. `wsl` is POSIX inside a WSL distribution, which
 * also takes the Windows forms of the same folders when they are pasted.
 */
export type PathFlavor = 'posix' | 'windows' | 'wsl';
/** One button of the address bar: what it shows, and the folder it goes to. */
export type PathSegment = { label: string; path: string };

/** `\\server\share`, the root of a Windows network path. */
const uncRoot = /^\\\\([^\\/]+)[\\/]+([^\\/]+)[\\/]*/;
/** `C:` followed by a separator or nothing. */
const driveRoot = /^([A-Za-z]:)(?:([\\/])[\\/]*|$)/;

/** The separator a path already uses, so a folder added to it reads the same. */
export function separatorOf(path: string): '/' | '\\' {
  return (uncRoot.test(path) || driveRoot.test(path)) && path.includes('\\') ? '\\' : '/';
}

/** A Windows path, by its drive or network root. Names in a POSIX path may hold `\`. */
export const isWindowsPath = (path: string) => uncRoot.test(path) || driveRoot.test(path);

/** A folder and one name inside it, with the separator the folder already uses. */
export function joinPath(folder: string, name: string) {
  if (!folder) return name;
  const separator = separatorOf(folder);
  return /[\\/]$/.test(folder) ? `${folder}${name}` : `${folder}${separator}${name}`;
}

/** The address bar's buttons for a folder, root first. */
export function pathSegments(path: string): PathSegment[] {
  if (!path) return [];
  let root: PathSegment | null = null;
  let rest = path;
  const unc = uncRoot.exec(path);
  const drive = driveRoot.exec(path);
  if (unc) {
    const label = `\\\\${unc[1]}\\${unc[2]}`;
    root = { label, path: `${label}\\` };
    rest = path.slice(unc[0].length);
  } else if (drive) {
    root = { label: drive[1].toUpperCase(), path: `${drive[1]}${drive[2] ?? '\\'}` };
    rest = path.slice(drive[0].length);
  } else if (path.startsWith('/')) {
    root = { label: '/', path: '/' };
    rest = path.replace(/^\/+/, '');
  }
  // A POSIX name may contain `\`, so only Windows roots split on it.
  const names = rest.split(root && root.path !== '/' ? /[\\/]+/ : /\/+/).filter(Boolean);
  const segments = root ? [root] : [];
  let folder = root?.path ?? '';
  for (const name of names) {
    folder = joinPath(folder, name);
    segments.push({ label: name, path: folder });
  }
  return segments;
}

/**
 * How many leading segments fold into one `…` button so the rest fit in `available`. The last
 * segment always stays, however long it is. `widths` are the segments' own, `fold` the button's.
 */
export function foldCount(widths: readonly number[], available: number, fold: number) {
  const total = widths.reduce((sum, width) => sum + width, 0);
  if (total <= available) return 0;
  let used = fold;
  let kept = 0;
  for (let i = widths.length - 1; i >= 0; i--) {
    if (kept > 0 && used + widths[i] > available) break;
    used += widths[i];
    kept++;
  }
  return widths.length - kept;
}

/** How the drive menu names a top: `C:` for a drive, a Mac volume by its name, others whole. */
export function driveLabel(root: string) {
  const drive = driveRoot.exec(root);
  if (drive) return drive[1].toUpperCase();
  const volume = /^\/Volumes\/([^/]+)\/?$/.exec(root);
  return volume ? volume[1] : root;
}

import { tr } from './i18n';
import type { TerminalLaunch } from './ipc';

/** POSIX single quoting. Plain paths stay as they are so the typed text reads naturally. */
export function posixQuote(path: string) {
  return /^[A-Za-z0-9_./@%+=:,-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`;
}

/**
 * Quoting that POSIX shells and fish read the same way, for a server whose login shell is unknown.
 * fish reads `\\` and `\'` inside single quotes as escapes, so those two characters go outside the
 * quotes as `\\` and `\'`, which both families read as the character itself.
 */
export function portableQuote(text: string) {
  if (/^[A-Za-z0-9_./@%+=:,-]+$/.test(text)) return text;
  if (!text) return "''";
  return text
    .split(/(['\\])/)
    .map((part) => (part === "'" || part === '\\' ? `\\${part}` : part && `'${part}'`))
    .join('');
}

/**
 * cmd has no quoting that stops `%name%`, but expanding a variable cannot run anything, and a
 * Windows file name cannot contain a double quote, so the quotes cannot be closed early.
 */
export const cmdQuote = (path: string) => (/[\s&()^;,=!'`%]/.test(path) ? `"${path}"` : path);

/**
 * PowerShell expands `$()` and backtick escapes inside double quotes, so only single quotes are
 * safe. It also closes a single-quoted string at the typographic quotes U+2018..U+201B, which are
 * legal in Windows file names; every one of them is doubled, as PowerShell's own escaper does.
 */
export const powershellQuote = (path: string) =>
  /^[A-Za-z0-9_.:\\/-]+$/.test(path) ? path : `'${path.replace(/['\u2018-\u201b]/g, '$&$&')}'`;

/** How a local tab's shell reads a typed path. Each quotes differently, so none can stand in. */
export type LocalShell = 'posix' | 'wsl' | 'powershell' | 'cmd';

/** Windows tabs are only `pwsh`, `powershell`, `cmd` and `wsl:<name>` (`local.rs`). */
export function localShell(
  target: { id: string; kind: 'shell' | 'wsl' },
  mac: boolean,
): LocalShell {
  if (target.kind === 'wsl') return 'wsl';
  if (mac) return 'posix';
  return target.id === 'cmd' ? 'cmd' : 'powershell';
}

/**
 * A path of the shell's own files as one word of its command line. A server counts as `posix`:
 * its login shell is unknown, and so is the one a local tab or a WSL distribution starts, so
 * those get the quoting Bash, Zsh and fish all read alike.
 */
export function quotePath(shell: LocalShell, path: string) {
  if (shell === 'cmd') return cmdQuote(path);
  return shell === 'powershell' ? powershellQuote(path) : portableQuote(path);
}

/** The line typed at a shell prompt to go to a folder. See `startLine` for why it is safe. */
export const cdLine = (folder: string) => `cd ${portableQuote(folder)}`;

/**
 * The line typed at a shell prompt to start a command in a folder. Bash, Zsh and fish all read it
 * the same way. The folder is absolute, so it can never be taken for an option of `cd`.
 */
export function startLine({ folder, command }: TerminalLaunch) {
  return folder ? `${cdLine(folder)} && ${command}` : command;
}

/**
 * A server folder for an agent to start in, or why it cannot be used. Empty means the login
 * folder. Agent start (DX.7) and agent chat (AC.1) share it; the chat backend checks the same.
 */
export function folderProblem(folder: string): string | null {
  if (!folder) return null;
  if (!folder.startsWith('/')) return tr('lib.shell.serverFolderPathMustStart');
  if (/\p{Cc}/u.test(folder) || folder.length > 4096) return tr('lib.shell.checkFolderPath');
  return null;
}

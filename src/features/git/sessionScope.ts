import type { AgentProgram } from '../../lib/agentResume';
import { isMac } from '../../lib/platform';
import type { DiffFile } from './gitDiff';
import { comparablePath, type PathStyle } from './gitWorktree';

/** The agent session a review was opened for from the agent monitor (AW.5). */
export type ReviewSession = {
  /** The monitor's machine: `local`, `wsl:<name>` or `ssh:<connectionId>`. */
  machine: string;
  program: AgentProgram;
  sessionId: string;
  /** The session's folder, which a relative path the agent gave is read against. */
  cwd: string;
};

/** What `agent_session_changes` returns. */
export type SessionChanges =
  /** A Claude Code session's edited files as its tools were given them; `partial` when not all. */
  | { kind: 'files'; paths: string[]; partial: boolean }
  /** The commit a Codex session started at, or null when its record names none. */
  | { kind: 'commit'; hash: string | null };

/** This PC's folders are Windows paths, except on a Mac; WSL and servers are POSIX. */
export const sessionPathStyle = (machine: string): PathStyle =>
  machine === 'local' && !isMac ? 'windows' : 'posix';

const absolute = (path: string, style: PathStyle) =>
  path.startsWith('/') || (style === 'windows' && /^([a-z]:)?[\\/]|^[a-z]:$/i.test(path));

/** `path` as compared, with `.` and `..` resolved and a relative one read against `cwd`. */
function resolved(path: string, cwd: string, style: PathStyle) {
  const whole = absolute(path, style) ? path : `${cwd}/${path}`;
  const parts: string[] = [];
  for (const part of comparablePath(whole, style).split('/')) {
    if (part === '.' || (part === '' && parts.length > 0)) continue;
    if (part === '..') {
      if (parts.length > 1) parts.pop();
    } else parts.push(part);
  }
  return parts.join('/') || '/';
}

/**
 * The edited files inside the repository at `root`, relative to it and spelled as compared: on
 * Windows in lower case with `/`, as the machine itself does not tell case apart.
 */
export function editedWithin(
  paths: readonly string[],
  root: string,
  cwd: string,
  style: PathStyle,
) {
  const top = resolved(root, root, style);
  const prefix = top.endsWith('/') ? top : `${top}/`;
  const inside = new Set<string>();
  for (const path of paths) {
    const full = resolved(path, cwd, style);
    if (full.startsWith(prefix) && full.length > prefix.length)
      inside.add(full.slice(prefix.length));
  }
  return inside;
}

/** Whether a changed file is one the session edited, by its name now or before a rename. */
export function editedFile(file: DiffFile, edited: ReadonlySet<string>, style: PathStyle) {
  const has = (path: string | null) => !!path && edited.has(comparablePath(path, style));
  return has(file.path) || has(file.oldPath);
}

/** Git's own spelling of a commit, as `DiffBase` takes it. */
export const isCommitHash = (hash: string) => /^[0-9a-f]{40}$/.test(hash);

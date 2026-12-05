import { tr } from '../../lib/i18n';
import type { MenuItem } from '../../components/ContextMenu';
import { portableQuote, powershellQuote, type LocalShell } from '../../lib/shell';
import { networkCommands, safeTerminalWord, type GitDialogRequest } from './gitWrite';

/**
 * Remotes and new repositories (GV.7): the `git_remote_list` reply (`git_apply/remote.rs`), the
 * URL rules the backend also enforces, and the lines typed in the terminal to publish, sync and
 * clone. Talking to a remote is typed in the terminal so that its questions can be answered there.
 */
export type RemoteEntry = {
  name: string;
  /** Empty when the remote has only a push URL. */
  fetchUrl: string;
  /** Empty means push goes to the fetch URL. */
  pushUrls: string[];
  /** A URL held a password or token, which the backend replaced with `***`. */
  hidden: boolean;
};
export type RemoteList = { remotes: RemoteEntry[]; truncated: boolean };

/** A remote a branch can be published to, with the line that does it, or null when unsafe. */
export type PublishChoice = { remote: string; command: string | null };

export type GitRemoteRequest =
  /** `publish` names a branch that could not be published for want of a remote. */
  | { kind: 'remotes'; publish?: string }
  | { kind: 'publish'; branch: string; choices: PublishChoice[] };

const commandTransports = ['ext', 'fd'];
const webSchemes = ['http', 'https', 'ftp', 'ftps'];
/** How the common hosts' access tokens start. A user name does not look like these. */
const tokenPrefixes = [
  'ghp_',
  'gho_',
  'ghu_',
  'ghs_',
  'ghr_',
  'github_pat_',
  'glpat-',
  'gldt-',
  'glptt-',
];
const maxUrl = 4096;
const maxFolderName = 255;

/** The `<transport>::` of a remote helper URL, and what follows it. */
function helper(url: string) {
  const match = /^([A-Za-z0-9+._-]+)::/.exec(url);
  return match ? { transport: match[1]!, address: url.slice(match[0].length) } : null;
}

/** The user part before `@`, when the address has one, and whether it goes to a web server. */
function userPart(address: string): { user: string; web: boolean } | null {
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(address);
  if (scheme) {
    const rest = address.slice(scheme[0].length);
    const authority = rest.slice(0, rest.search(/[/?#]|$/));
    const at = authority.lastIndexOf('@');
    return at < 0
      ? null
      : { user: authority.slice(0, at), web: webSchemes.includes(scheme[1]!.toLowerCase()) };
  }
  // `user@host:path`: Git reads the text before the first `/` as the host part. A drive is a path.
  const host = address.slice(0, address.search(/\/|$/));
  if (/^[A-Za-z]:/.test(address) || !host.includes(':')) return null;
  const at = host.lastIndexOf('@');
  return at < 0 ? null : { user: host.slice(0, at), web: false };
}

const tokenLike = (user: string) =>
  tokenPrefixes.some((prefix) => user.toLowerCase().startsWith(prefix)) ||
  (user.length >= 30 && /\d/.test(user) && /^[A-Za-z0-9_.-]+$/.test(user));

/** Whether a URL carries a password, or a token where an HTTPS user name goes. */
export function hasSecret(url: string) {
  const part = userPart(helper(url)?.address ?? url);
  if (!part) return false;
  return /:|%3a/i.test(part.user) || (part.web && tokenLike(part.user));
}

/**
 * Why Git should not keep this URL, or null. The backend (`check_url`) refuses the same, and its
 * messages are the ones shown here.
 */
export function urlProblem(url: string): string | null {
  if (!url || url.length > maxUrl || url.trim() !== url || /\p{Cc}/u.test(url))
    return tr('native.gitRemote.urlInvalid');
  if (url.startsWith('-')) return tr('native.gitRemote.urlOption');
  const transport = helper(url)?.transport;
  if (transport && commandTransports.includes(transport.toLowerCase()))
    return tr('native.gitRemote.urlTransport', { transport });
  if (hasSecret(url)) return tr('native.gitRemote.urlSecret');
  return null;
}

/** Why a new folder cannot have this name, or null. The same on every system the app runs on. */
export function folderNameProblem(name: string): string | null {
  if (
    !name ||
    name === '.' ||
    name === '..' ||
    name.length > maxFolderName ||
    name.startsWith('-') ||
    /[\\/<>:"|?*]|\p{Cc}/u.test(name)
  )
    return tr('git.gitRemote.folderNameInvalid');
  return null;
}

/** The folder `git clone` would make for a URL: its last part without `.git`. */
export function cloneFolderName(url: string) {
  const address = (helper(url)?.address ?? url).trim().replace(/[\\/]+$/, '');
  const last = address.split(/[\\/:]/).at(-1) ?? '';
  return last.replace(/\.git$/i, '');
}

/**
 * One word of a command line for the shell that reads it, or null when it cannot be typed so the
 * shell passes it on unchanged. cmd has no quoting that stops `%name%` or `!`, and Windows
 * PowerShell 5.1 drops the double quotes inside an argument it passes to a program.
 */
export function terminalWord(shell: LocalShell, word: string): string | null {
  if (!word || /\p{Cc}/u.test(word)) return null;
  if (safeTerminalWord(word)) return word;
  if (shell === 'cmd') return /["%!]/.test(word) ? null : `"${word}"`;
  if (shell === 'powershell') return word.includes('"') ? null : powershellQuote(word);
  return portableQuote(word);
}

/** `first`, then `second` only if it succeeded. Windows PowerShell 5.1 has no `&&`. */
export const thenLine = (shell: LocalShell, first: string, second: string) =>
  shell === 'powershell' ? `${first}; if ($?) { ${second} }` : `${first} && ${second}`;

/** Pushes a branch that has no upstream yet and makes the pushed branch its upstream. */
export function publishLine(shell: LocalShell, remote: string, branch: string) {
  const r = terminalWord(shell, remote);
  const b = terminalWord(shell, branch);
  return r && b ? `git push -u ${r} ${b}` : null;
}

/** Pull, and push only if the pull worked: a conflict or a refused pull stops there. */
export const syncLine = (shell: LocalShell) =>
  thenLine(shell, networkCommands.pull, networkCommands.push);

/** `target` is the absolute folder to make, so the line works wherever the shell is. */
export function cloneLine(shell: LocalShell, url: string, target: string) {
  const u = terminalWord(shell, url);
  const t = terminalWord(shell, target);
  return u && t ? `git clone ${u} ${t}` : null;
}

/** A new folder's path inside `folder`, in the Git view's spelling (`/` on every system). */
export const childFolder = (folder: string, name: string) =>
  `${folder.replace(/\/+$/, '')}/${name}`;

export type PushPlan =
  | { kind: 'publish'; command: string }
  | { kind: 'choose'; branch: string; choices: PublishChoice[] }
  | { kind: 'noRemote'; branch: string }
  | { kind: 'unsafe' };

/**
 * What the push button does on a branch without an upstream: publish it to the only remote, ask
 * which one when there are several (`origin` first), or lead to adding one when there is none.
 */
export function publishPlan(shell: LocalShell, branch: string, remotes: string[]): PushPlan {
  if (!remotes.length) return { kind: 'noRemote', branch };
  const ordered = [...remotes].sort((a, b) => Number(b === 'origin') - Number(a === 'origin'));
  const choices = ordered.map((remote) => ({
    remote,
    command: publishLine(shell, remote, branch),
  }));
  if (choices.length > 1) return { kind: 'choose', branch, choices };
  const command = choices[0]!.command;
  return command ? { kind: 'publish', command } : { kind: 'unsafe' };
}

/** What the push item does for this repository before any remote is read. */
export const needsPublish = (repo: { branch: string | null; upstream: string | null }) =>
  !!repo.branch && !repo.upstream;

/** Sync, after push in the view's menu. Without an upstream there is nothing to pull. */
export function syncItem(
  repo: { branch: string | null; upstream: string | null },
  sync: () => void,
): MenuItem {
  return {
    label: tr('git.gitRemote.sync'),
    disabled: !repo.upstream,
    hint: repo.upstream ? undefined : tr('git.gitRemote.syncNeedsUpstream'),
    run: sync,
  };
}

export const remotesItem = (ask: (request: GitDialogRequest) => void): MenuItem => ({
  label: tr('git.gitRemote.manage'),
  run: () => ask({ kind: 'remotes' }),
});

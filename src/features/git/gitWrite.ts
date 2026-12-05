import { tr } from '../../lib/i18n';
import type { GitIntegrateRequest, GitOperation, ResolveSide } from './gitIntegrate';
import type { GitManageRequest } from './gitManage';
import type { GitRemoteRequest } from './gitRemote';
import type { GitWorktreeRequest } from './gitWorktree';
/** What the Git view asks `git_apply` to do (`git_apply.rs`), and how its answers read. */
export type GitAction =
  | { kind: 'stage'; paths: string[] | null }
  | { kind: 'unstage'; paths: string[] | null }
  | { kind: 'commit'; message: string; amend: boolean }
  | { kind: 'discard'; paths: string[]; untracked: string[] }
  | { kind: 'branchCreate'; name: string }
  | { kind: 'checkout'; branch: string }
  | { kind: 'stashPush'; message: string; includeUntracked: boolean }
  | { kind: 'stashPop' }
  | { kind: 'tag'; name: string; message: string }
  /** GV.5. `force` is `-D`, chosen separately after `-d` said the branch is not merged. */
  | { kind: 'branchDelete'; name: string; force: boolean }
  | { kind: 'branchRename'; from: string; to: string }
  /** `head` is the commit the view showed; Git is not asked when HEAD has moved since. */
  | { kind: 'undoCommit'; head: string }
  | { kind: 'stashApply'; index: number; hash: string; pop: boolean }
  | { kind: 'stashDrop'; index: number; hash: string }
  | { kind: 'stashPaths'; paths: string[]; includeUntracked: boolean }
  | { kind: 'tagDelete'; name: string }
  | { kind: 'ignoreAdd'; pattern: string }
  /** AW.6. `create` makes `branch` from HEAD; otherwise the existing branch is checked out. */
  | { kind: 'worktreeAdd'; path: string; branch: string; create: boolean }
  /** `path` as `worktree list` spells it. Never forced. */
  | { kind: 'worktreeRemove'; path: string }
  /** GV.6. `name` and `onto` are full branch refs; `head` is the HEAD the view showed. */
  | { kind: 'merge'; name: string; head: string }
  | { kind: 'rebase'; onto: string; head: string }
  | { kind: 'cherryPick'; commit: string; head: string }
  /** An empty message keeps Git's own. */
  | { kind: 'revert'; commit: string; head: string; message: string }
  | { kind: 'checkoutCommit'; commit: string }
  | { kind: 'branchAt'; name: string; commit: string; checkout: boolean }
  /** A message on a continue commits with it instead of Git's; a rebase keeps each commit's. */
  | {
      kind: 'sequence';
      operation: GitOperation;
      step: 'continue' | 'skip' | 'abort';
      message: string;
    }
  /** GV.8. `check` stops when conflict markers are left in a file marked resolved. */
  | { kind: 'resolve'; path: string; side: ResolveSide; check: boolean }
  /** GV.7. The URL is checked by `urlProblem` here and by the backend again. */
  | { kind: 'remoteAdd'; name: string; url: string }
  | { kind: 'remoteRename'; from: string; to: string }
  | { kind: 'remoteSetUrl'; name: string; url: string }
  | { kind: 'remoteRemove'; name: string }
  /** In a folder that is not a repository yet. */
  | { kind: 'init' };

export type GitApplyResult =
  | { kind: 'done'; commands: string[] }
  | {
      kind: 'failed';
      commands: string[];
      reason:
        | 'identity'
        | 'noGit'
        | 'timeout'
        | 'tooLarge'
        | 'notMerged'
        | 'changed'
        | 'exists'
        | 'dirty'
        | 'links'
        | 'uncommitted'
        | 'conflicts'
        | 'markers'
        | 'git';
      detail: string;
    }
  /** Git stopped part way and left `operation` in progress, usually for conflicts. */
  | {
      kind: 'paused';
      commands: string[];
      operation: GitOperation;
      conflicts: number;
      detail: string;
    };

const failureAdvice = {
  get identity() {
    return tr('git.gitWrite.noCommitAuthorNameOr');
  },
  noGit: '',
  get timeout() {
    return tr('git.gitWrite.gitCommandExceededTimeLimit');
  },
  get tooLarge() {
    return tr('git.gitWrite.gitOutputWasTooLarge');
  },
  notMerged: '',
  get changed() {
    return tr('git.gitManage.listChanged');
  },
  get exists() {
    return tr('git.gitWorktree.pathExists');
  },
  get dirty() {
    return tr('git.gitWorktree.hasChanges');
  },
  links: '',
  get uncommitted() {
    return tr('git.gitIntegrate.uncommitted');
  },
  get conflicts() {
    return tr('git.gitIntegrate.conflictsLeft');
  },
  get markers() {
    return tr('git.gitIntegrate.markersLeft');
  },
  git: '',
};

/** Git's own first line, after what the app can say about it. */
export function failureText(result: Extract<GitApplyResult, { kind: 'failed' }>) {
  const parts = [failureAdvice[result.reason], result.detail].filter(Boolean);
  return parts.join(' ') || tr('git.gitWrite.gitCommandFailed');
}

/** What is typed in the terminal. They need answers the app cannot give: keys, tokens, host keys. */
export const networkCommands = {
  fetch: 'git fetch',
  pull: 'git pull',
  push: 'git push',
  forcePush: 'git push --force-with-lease',
} as const;

/**
 * A branch name that means the same in every shell, unquoted. Bash, Zsh, PowerShell and cmd quote
 * differently, so anything else is refused rather than quoted for the wrong one.
 */
export const safeTerminalWord = (name: string) =>
  /^[\p{L}\p{N}_][\p{L}\p{N}_./-]*$/u.test(name) && !name.includes('..');

/** The line that checks out a remote branch, or null when the name cannot be typed safely. */
export const trackCommand = (remote: string) =>
  safeTerminalWord(remote) ? `git checkout --track ${remote}` : null;

export type BranchChoices = { local: string[]; remote: string[] };

/**
 * Branches to switch to. A remote branch that has a local one of the same name is left out, since
 * switching to the local one is what is meant.
 */
export function branchChoices(refs: string[], current: string | null): BranchChoices {
  const heads = refs.flatMap((ref) =>
    ref.startsWith('refs/heads/') ? [ref.slice('refs/heads/'.length)] : [],
  );
  const known = new Set(heads);
  const remote = refs.flatMap((ref) => {
    if (!ref.startsWith('refs/remotes/')) return [];
    const name = ref.slice('refs/remotes/'.length);
    const short = name.slice(name.indexOf('/') + 1);
    return short === 'HEAD' || known.has(short) ? [] : [name];
  });
  return { local: heads.filter((name) => name !== current), remote };
}

export type BranchPick = { kind: 'create' | 'local' | 'remote' | 'tag'; name: string };

/**
 * The rows of the branch picker, narrowed by what was typed. Creating one is always offered. Tags
 * come last: choosing one opens its menu.
 */
export function branchPicks(
  choices: BranchChoices,
  filter: string,
  tags: readonly string[] = [],
): BranchPick[] {
  const wanted = filter.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(wanted);
  return [
    { kind: 'create', name: '' },
    ...choices.local.filter(matches).map((name): BranchPick => ({ kind: 'local', name })),
    ...choices.remote.filter(matches).map((name): BranchPick => ({ kind: 'remote', name })),
    ...tags.filter(matches).map((name): BranchPick => ({ kind: 'tag', name })),
  ];
}

export type DiscardTarget = {
  paths: string[];
  untracked: string[];
  /** Files the list leaves out because their names are not readable. */
  omitted?: number;
};

export type GitDialogRequest =
  | { kind: 'discard'; target: DiscardTarget }
  | { kind: 'forcePush' }
  | { kind: 'terminal'; command: string }
  /** `name` starts the field, as what was typed while looking for a branch. */
  | { kind: 'branchCreate'; name?: string }
  | { kind: 'checkout' }
  | { kind: 'tag' }
  | { kind: 'stash' }
  | GitManageRequest
  | GitWorktreeRequest
  | GitIntegrateRequest
  | GitRemoteRequest;

export type GitLogEntry = {
  id: number;
  command: string;
  where: 'app' | 'terminal';
  /** A typed command's result stays in the terminal, so it has none here. */
  result: 'done' | 'failed' | 'paused' | 'typed';
  detail: string;
};

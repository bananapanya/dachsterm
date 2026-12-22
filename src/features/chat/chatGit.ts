/** A chat folder's Git repository as the branch chip shows it (AC.13). */

/** What `chat_git_refs` gives back (`git_diff.rs`): full ref names, and each worktree's branch. */
export type GitRefs = {
  root: string;
  worktrees: { path: string; branch: string | null }[];
  refs: string[];
  truncated: boolean;
};

export type ChatGit = {
  root: string;
  /** The branch checked out in the chat's folder. Null on a detached HEAD. */
  branch: string | null;
  locals: string[];
  /** Branches only a remote has, as `origin/name`. Switching to one makes it here. */
  remotes: string[];
  /** The repository's other worktrees, each with its branch. */
  worktrees: { path: string; branch: string | null }[];
};

const heads = 'refs/heads/';
const remotes = 'refs/remotes/';
const short = (ref: string | null) => (ref?.startsWith(heads) ? ref.slice(heads.length) : null);
/**
 * Git prints a Windows path with `/` where the agent and the folder lists have `\`, and may or may
 * not end a root with one.
 */
const spelled = (path: string) =>
  (/^[A-Za-z]:[\\/]|^\\\\/.test(path) ? path.replace(/\\/g, '/') : path).replace(/\/+$/, '');
export const samePath = (a: string, b: string) => spelled(a) === spelled(b);

export function gitOf(refs: GitRefs): ChatGit {
  const locals = refs.refs.filter((r) => r.startsWith(heads)).map((r) => r.slice(heads.length));
  const known = new Set(locals);
  const remoteOnly = refs.refs
    .filter((r) => r.startsWith(remotes))
    .map((r) => r.slice(remotes.length))
    // `origin/HEAD` points at a branch; it is not one.
    .filter((name) => !name.endsWith('/HEAD') && !known.has(name.slice(name.indexOf('/') + 1)));
  const here = refs.worktrees.find((w) => samePath(w.path, refs.root));
  return {
    root: refs.root,
    branch: short(here?.branch ?? null),
    locals,
    remotes: remoteOnly,
    worktrees: refs.worktrees
      .filter((w) => w !== here)
      .map((w) => ({ path: w.path, branch: short(w.branch) })),
  };
}

export type BranchChoice =
  | { kind: 'local'; name: string; current: boolean; elsewhere: boolean }
  /** `name` as shown, `origin/x`, which the new branch `branch`, `x`, is made from and follows. */
  | { kind: 'remote'; name: string; branch: string }
  | { kind: 'create'; name: string };

/** A name Git takes for a new branch, as far as can be told without asking it. */
export const branchNameFits = (name: string) =>
  /^[^\s~^:?*[\\\p{Cc}-][^\s~^:?*[\\\p{Cc}]*$/u.test(name) &&
  !name.includes('..') &&
  !name.endsWith('/') &&
  !name.endsWith('.lock') &&
  name.length <= 200;

export const choiceKey = (choice: BranchChoice) => `${choice.kind}:${choice.name}`;
/** A branch that cannot be switched to here: the one checked out, here or in another worktree. */
export const fixedChoice = (choice: BranchChoice) =>
  choice.kind === 'local' && (choice.current || choice.elsewhere);

/**
 * The row Enter takes. The one the arrow keys chose (`picked`, its key) while it is still listed;
 * else, once something is typed, the branch of just that name, or the first that can be switched
 * to. With nothing typed it is the first row: the current branch, which Enter leaves alone.
 */
export function chosenIndex(choices: BranchChoice[], picked: string | null, typed: string) {
  const kept = picked === null ? -1 : choices.findIndex((c) => choiceKey(c) === picked);
  const name = typed.trim();
  if (kept >= 0 || !name) return Math.max(kept, 0);
  // A branch there is: making one of that name is offered only when there is none.
  const named = (c: BranchChoice) =>
    c.kind !== 'create' && (c.kind === 'remote' ? c.branch : c.name) === name;
  const exact = choices.findIndex((c) => !fixedChoice(c) && named(c));
  return Math.max(exact >= 0 ? exact : choices.findIndex((c) => !fixedChoice(c)), 0);
}

/** The row an arrow key goes to from `at`, past those that cannot be switched to. */
export function steppedIndex(choices: BranchChoice[], at: number, down: boolean) {
  const count = choices.length;
  for (let step = 1; step <= count; step++) {
    const next = (at + (down ? step : count - step)) % count;
    if (!fixedChoice(choices[next])) return next;
  }
  return at;
}

/**
 * The branches the picker lists for what was typed: the current one first, then local ones, then
 * those only a remote has, and making a new one when the name is not taken. A branch checked out
 * in another worktree cannot be switched to here, and says so.
 */
export function branchChoices(git: ChatGit, typed: string): BranchChoice[] {
  const word = typed.trim().toLowerCase();
  const has = (name: string) => name.toLowerCase().includes(word);
  const elsewhere = new Set(git.worktrees.flatMap((w) => w.branch ?? []));
  const locals: BranchChoice[] = git.locals
    .filter(has)
    .map((name) => ({
      kind: 'local' as const,
      name,
      current: name === git.branch,
      elsewhere: elsewhere.has(name),
    }))
    .sort((a, b) => Number(b.current) - Number(a.current));
  const remote: BranchChoice[] = git.remotes
    .filter(has)
    .map((name) => ({ kind: 'remote', name, branch: name.slice(name.indexOf('/') + 1) }));
  const name = typed.trim();
  const taken =
    git.locals.includes(name) || remote.some((r) => r.kind === 'remote' && r.branch === name);
  const create: BranchChoice[] =
    name && !taken && branchNameFits(name) ? [{ kind: 'create', name }] : [];
  return [...locals, ...remote, ...create];
}

/** A folder as a chip shows it: its last two parts, which name a project better than its root. */
export function folderLabel(folder: string) {
  const parts = folder.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return folder;
  return `…/${parts.slice(-2).join('/')}`;
}

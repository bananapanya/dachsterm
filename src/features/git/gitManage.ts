import { tr } from '../../lib/i18n';
import type { MenuItem, MenuPoint } from '../../components/ContextMenu';
import type { GraphRef } from './commitGraphModel';
import { splitPath, type GitRow, type GitViewRepo } from './gitViewModel';
import { addWorktreeItem } from './gitWorktree';
import {
  safeTerminalWord,
  type GitAction,
  type GitApplyResult,
  type GitDialogRequest,
} from './gitWrite';

/**
 * Branch, stash, tag and `.gitignore` management (GV.5): the replies of `git_stash_list` and
 * `git_tag_list` (`git_lists.rs`), and the menus that act on them. Each menu is a list from a pure
 * function, so a later action is one more item.
 */
export type StashEntry = {
  /** `n` of `stash@{n}`. */
  index: number;
  hash: string;
  /** Seconds since the epoch. */
  time: number;
  /** Git's own line: `On main: message`, or `WIP on main: 1a2b3c4 subject` without a message. */
  subject: string;
};
export type StashList = { stashes: StashEntry[]; truncated: boolean };
export type TagList = { tags: string[]; truncated: boolean };

/** A reference a menu acts on. A remote branch is `origin/feat/x`. */
export type RefTarget =
  | { kind: 'branch'; name: string; current: boolean }
  | { kind: 'remote'; name: string }
  | { kind: 'tag'; name: string };

/**
 * Opens a reference's menu. `before` runs ahead of the chosen item, such as closing the branch
 * picker the menu was opened from.
 */
export type RefMenu = (target: RefTarget, at: MenuPoint | HTMLElement, before?: () => void) => void;

/** A graph pill's menu target. A detached HEAD has none. */
export function refTargetOf(ref: GraphRef): RefTarget | null {
  if (ref.kind === 'head') return null;
  return ref.kind === 'branch'
    ? { kind: 'branch', name: ref.name, current: ref.current }
    : { kind: ref.kind, name: ref.name };
}

/** The dialogs of these actions, as part of the Git view's `GitDialogRequest`. */
export type GitManageRequest =
  | { kind: 'branchRename'; name: string }
  /** `force` asks for `-D`, after `-d` said the branch is not merged. */
  | { kind: 'branchDelete'; name: string; force: boolean }
  | { kind: 'remoteBranchDelete'; name: string; command: string }
  | { kind: 'undoCommit'; head: string; pushed: boolean }
  | { kind: 'stashDrop'; stash: StashEntry }
  | { kind: 'tagDelete'; name: string }
  | { kind: 'ignore'; path: string };

export type StashLabel = { message: string; branch: string | null };

/** What a stash entry says, apart from the branch it was made on. Git runs with `LC_ALL=C`. */
export function stashLabel(subject: string): StashLabel {
  const match = /^(?:WIP on|On) ([^:]*): ([\s\S]*)$/.exec(subject);
  if (!match) return { message: subject, branch: null };
  return { branch: match[1]!, message: match[2]! };
}

export const stashName = (stash: Pick<StashEntry, 'index'>) => `stash@{${stash.index}}`;

/** `origin/feat/x` as its remote and branch. Remote names hold no `/` in practice. */
export function splitRemote(name: string) {
  const at = name.indexOf('/');
  return at > 0 && at < name.length - 1
    ? { remote: name.slice(0, at), branch: name.slice(at + 1) }
    : null;
}

/** The line that deletes a remote branch, or null when it cannot be typed safely. */
export function remoteDeleteCommand(name: string) {
  const parts = splitRemote(name);
  return parts && safeTerminalWord(parts.remote) && safeTerminalWord(parts.branch)
    ? `git push ${parts.remote} --delete ${parts.branch}`
    : null;
}

/** The remote the current branch pushes to, or `origin` when it has none. */
export const pushRemote = (repo: Pick<GitViewRepo, 'upstream'>) =>
  (repo.upstream && splitRemote(repo.upstream)?.remote) || 'origin';

/** `refs/tags/` so a branch of the same name is not pushed instead. */
export const tagPushCommand = (remote: string, tag: string) =>
  safeTerminalWord(remote) && safeTerminalWord(tag) ? `git push ${remote} refs/tags/${tag}` : null;

/**
 * Whether HEAD is already on its upstream. Undoing it then means the next push has to be forced.
 * Without an upstream nothing of this branch has been pushed.
 */
export const headPushed = (repo: Pick<GitViewRepo, 'upstream' | 'ahead'>) =>
  !!repo.upstream && repo.ahead === 0;

/** A name read literally by `.gitignore`: wildcards, a backslash and trailing spaces escaped. */
function literal(text: string) {
  return text
    .replace(/[\\*?[]/g, (c) => `\\${c}`)
    .replace(/ +$/, (spaces) => spaces.replace(/ /g, '\\ '));
}

export type IgnoreChoice = { kind: 'file' | 'name' | 'extension'; pattern: string };

/**
 * The lines that ignore an untracked file: only this one (from the root), every file of this
 * name, or every file with its extension. A name starting with a dot has no extension.
 */
export function ignoreChoices(path: string): IgnoreChoice[] {
  const { name } = splitPath(path);
  const choices: IgnoreChoice[] = [{ kind: 'file', pattern: `/${literal(path)}` }];
  if (path.includes('/')) {
    const own = literal(name);
    choices.push({ kind: 'name', pattern: /^[#!]/.test(own) ? `\\${own}` : own });
  }
  const dot = name.lastIndexOf('.');
  if (dot > 0 && dot < name.length - 1)
    choices.push({ kind: 'extension', pattern: `*${literal(name.slice(dot))}` });
  return choices;
}

type Ask = (request: GitDialogRequest) => void;

export type RefActions = {
  busy: boolean;
  ask: Ask;
  /** Types a line in the tab's terminal. */
  type: (command: string) => void;
  /** Where a tag is pushed. */
  remote: string;
  /**
   * Opens the change review on what a full ref name changed since it parted from HEAD (GV.4).
   * Absent where the tab cannot open a review.
   */
  compare?: (ref: string) => void;
  /** Merge and rebase into the current branch (GV.6, `gitIntegrate.ts`). */
  integrate?: (target: RefTarget) => MenuItem[];
};

const fullRef = (target: RefTarget) =>
  `refs/${target.kind === 'branch' ? 'heads' : target.kind === 'remote' ? 'remotes' : 'tags'}/${target.name}`;

/** `HEAD...ref` in the review: the current branch itself has nothing to compare. */
function compareItems(target: RefTarget, compare: RefActions['compare']): MenuItem[] {
  if (!compare) return [];
  const current = target.kind === 'branch' && target.current;
  return [
    {
      label: tr('git.gitManage.compareWithCurrent'),
      separated: true,
      disabled: current,
      run: () => compare(fullRef(target)),
    },
  ];
}

/** A branch's, remote branch's or tag's menu. Talking to a remote goes through the terminal. */
export function refItems(target: RefTarget, actions: RefActions): MenuItem[] {
  const { busy, ask } = actions;
  if (target.kind === 'branch')
    return [
      {
        label: tr('git.gitManage.renameBranch'),
        disabled: busy,
        run: () => ask({ kind: 'branchRename', name: target.name }),
      },
      {
        label: tr('git.gitManage.deleteBranch'),
        danger: true,
        disabled: busy || target.current,
        hint: target.current ? tr('git.gitManage.currentBranchCannotBeDeleted') : undefined,
        run: () => ask({ kind: 'branchDelete', name: target.name, force: false }),
      },
      ...(actions.integrate?.(target) ?? []),
      { ...addWorktreeItem(ask, busy, target), separated: true },
      ...compareItems(target, actions.compare),
    ];
  if (target.kind === 'remote') {
    const command = remoteDeleteCommand(target.name);
    return [
      {
        label: tr('git.gitManage.deleteOnRemote'),
        danger: true,
        disabled: !command,
        hint: command ? undefined : tr('git.gitManage.cannotBeTypedSafely'),
        run: () => command && ask({ kind: 'remoteBranchDelete', name: target.name, command }),
      },
      ...(actions.integrate?.(target) ?? []),
      ...compareItems(target, actions.compare),
    ];
  }
  const command = tagPushCommand(actions.remote, target.name);
  return [
    {
      label: tr('git.gitManage.pushTag', { remote: actions.remote }),
      disabled: !command,
      hint: command ? undefined : tr('git.gitManage.cannotBeTypedSafely'),
      run: () => command && actions.type(command),
    },
    {
      label: tr('git.gitManage.deleteTag'),
      danger: true,
      disabled: busy,
      run: () => ask({ kind: 'tagDelete', name: target.name }),
    },
    ...compareItems(target, actions.compare),
  ];
}

export type StashActions = {
  busy: boolean;
  ask: Ask;
  apply: (action: GitAction) => void;
  /** Shows the files the entry changed. */
  show: (stash: StashEntry) => void;
};

export function stashItems(stash: StashEntry, actions: StashActions): MenuItem[] {
  const { busy } = actions;
  const take = (pop: boolean) => () =>
    actions.apply({ kind: 'stashApply', index: stash.index, hash: stash.hash, pop });
  return [
    { label: tr('git.gitManage.showStash'), run: () => actions.show(stash) },
    { label: tr('git.gitManage.applyStash'), separated: true, disabled: busy, run: take(false) },
    { label: tr('git.gitManage.popStash'), disabled: busy, run: take(true) },
    {
      label: tr('git.gitManage.dropStash'),
      separated: true,
      danger: true,
      disabled: busy,
      run: () => actions.ask({ kind: 'stashDrop', stash }),
    },
  ];
}

export type RowManageActions = {
  busy: boolean;
  /** A stash needs a commit to start from. */
  hasCommit: boolean;
  ask: Ask;
  apply: (action: GitAction) => void;
};

/** What a changed file's menu adds after its own actions. A conflict has to be resolved first. */
export function rowManageItems(row: GitRow, actions: RowManageActions): MenuItem[] {
  if (row.group === 'conflict') return [];
  const untracked = row.group === 'untracked';
  // A staged rename is two index entries, as when unstaging it.
  const paths = row.oldPath ? [row.path, row.oldPath] : [row.path];
  const items: MenuItem[] = [
    {
      label: tr('git.gitManage.stashThisFile'),
      separated: true,
      disabled: actions.busy || !row.readable || !actions.hasCommit,
      run: () => actions.apply({ kind: 'stashPaths', paths, includeUntracked: untracked }),
    },
  ];
  if (untracked)
    items.push({
      label: tr('git.gitManage.addToGitignore'),
      disabled: actions.busy || !row.readable,
      run: () => actions.ask({ kind: 'ignore', path: row.path }),
    });
  return items;
}

/** The commit box menu's undo. It always asks, and says more when the commit was pushed. */
export function undoCommitItem(repo: GitViewRepo | null, busy: boolean, ask: Ask): MenuItem {
  const head = repo?.oid;
  return {
    label: tr('git.gitManage.undoLastCommit'),
    separated: true,
    disabled: busy || !head,
    run: () => repo && head && ask({ kind: 'undoCommit', head, pushed: headPushed(repo) }),
  };
}

/**
 * Deletes a local branch with `-d`. When Git refuses because the branch is not merged, it asks
 * again whether to force it with `-D`; it never forces by itself. Resolves to whether it was deleted.
 */
export async function deleteBranch(
  run: (action: GitAction) => Promise<GitApplyResult | null>,
  ask: Ask,
  name: string,
  force: boolean,
) {
  const result = await run({ kind: 'branchDelete', name, force });
  if (!force && result?.kind === 'failed' && result.reason === 'notMerged')
    ask({ kind: 'branchDelete', name, force: true });
  return result?.kind === 'done';
}

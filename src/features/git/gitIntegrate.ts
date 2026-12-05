import { tr } from '../../lib/i18n';
import type { MenuItem } from '../../components/ContextMenu';
import type { GraphCommit } from './commitGraphModel';
import type { RefTarget } from './gitManage';
import type { GitRow, GitViewRepo } from './gitViewModel';
import type { GitAction, GitApplyResult, GitDialogRequest } from './gitWrite';

/**
 * Merge, rebase and the commit graph's actions (GV.6), what one of them left in progress, and
 * resolving its conflicts from the Git view (GV.8). The menus are lists from pure functions; the
 * actions themselves are `git_apply` variants (`git_apply/integrate.rs`, `conflict.rs`).
 */
export type GitOperation = 'merge' | 'rebase' | 'cherryPick' | 'revert';
export type ResolveSide = 'ours' | 'theirs' | 'resolved';

/** `git_view`'s `progress` (`git_status/progress.rs`). */
export type GitProgress = {
  operation: GitOperation;
  /** What conflict markers call HEAD: the branch, or in a rebase what it goes onto. May be empty. */
  ours: string;
  /** What is brought in: a branch, or `<short hash> <subject>`. May be empty. */
  theirs: string;
  /** In a rebase, the branch being rebased. */
  branch: string | null;
  /** In a rebase, the commit it is at and how many there are. */
  step: [number, number] | null;
};

export type CommitRef = { hash: string; subject: string };

/** The dialogs of these actions, as part of the Git view's `GitDialogRequest`. */
export type GitIntegrateRequest =
  /** `ref` is the full name, `name` the one shown, `current` the branch it goes into. */
  | { kind: 'merge'; ref: string; name: string; head: string; current: string }
  | { kind: 'rebase'; ref: string; name: string; head: string; current: string }
  | { kind: 'cherryPick'; commit: CommitRef; head: string; current: string }
  | { kind: 'revert'; commit: CommitRef; head: string; current: string }
  | { kind: 'checkoutCommit'; commit: CommitRef }
  | { kind: 'branchAt'; commit: CommitRef }
  | { kind: 'sequence'; operation: GitOperation; step: 'skip' | 'abort'; theirs: string }
  /** Taking one side of a file, which replaces what the user did in it. */
  | { kind: 'resolveSide'; path: string; side: 'ours' | 'theirs'; label: string }
  /** Marking a file resolved when Git still finds conflict markers in it. */
  | { kind: 'markers'; path: string };

type Ask = (request: GitDialogRequest) => void;

const operationLabel = {
  get merge() {
    return tr('git.gitIntegrate.operationMerge');
  },
  get rebase() {
    return tr('git.gitIntegrate.operationRebase');
  },
  get cherryPick() {
    return tr('git.gitIntegrate.operationCherryPick');
  },
  get revert() {
    return tr('git.gitIntegrate.operationRevert');
  },
};
export const operationName = (operation: GitOperation) => operationLabel[operation];

/** `label (name)`, or the label alone when the side has no name. */
export const named = (label: string, name: string) =>
  name ? tr('git.gitIntegrate.labelNamed', { label, name }) : label;

/** The in-progress line's words: what is happening, between what, how far, and what is left. */
export function progressText(progress: GitProgress, conflicts: number) {
  const parts = [
    tr('git.gitIntegrate.inProgress', { operation: operationName(progress.operation) }),
  ];
  const { ours, theirs, branch, step } = progress;
  if (progress.operation === 'rebase') {
    if (branch && ours) parts.push(`${branch} → ${ours}`);
    if (step) parts.push(`${step[0]}/${step[1]}`);
  } else if (progress.operation === 'merge') {
    if (theirs && ours) parts.push(`${theirs} → ${ours}`);
  } else if (theirs) parts.push(theirs);
  if (conflicts) parts.push(tr('git.gitIntegrate.conflictCount', { count: conflicts }));
  return parts.join(' · ');
}

/**
 * The names of a conflict's two sides. In a rebase "current" is what the branch goes onto and
 * "incoming" the branch's own commit, the reverse of a merge, so the real names are what tell
 * them apart. Git's own marker labels stand in when the view has not named them.
 */
export function sideNames(
  progress: GitProgress | null | undefined,
  markers: { current: string; incoming: string } = { current: '', incoming: '' },
) {
  return {
    current: progress?.ours || markers.current,
    incoming: progress?.theirs || markers.incoming,
  };
}

/** Why the repository cannot start another of these now, or null when it can. */
function blocked(repo: Pick<GitViewRepo, 'oid' | 'progress'> | null) {
  if (!repo?.oid) return tr('git.gitIntegrate.noCommit');
  if (repo.progress) return tr('git.gitIntegrate.finishFirst');
  return null;
}

export type IntegrateRefActions = {
  busy: boolean;
  ask: Ask;
  repo: Pick<GitViewRepo, 'branch' | 'oid' | 'progress'> | null;
};

const fullRef = (target: RefTarget) =>
  `refs/${target.kind === 'branch' ? 'heads' : 'remotes'}/${target.name}`;

/** A branch's or remote branch's merge and rebase, into the branch checked out now. */
export function integrateRefItems(target: RefTarget, actions: IntegrateRefActions): MenuItem[] {
  if (target.kind === 'tag' || (target.kind === 'branch' && target.current)) return [];
  const { repo, busy, ask } = actions;
  const current = repo?.branch ?? '';
  const why = blocked(repo) ?? (current ? null : tr('git.gitIntegrate.needsBranch'));
  const request = (kind: 'merge' | 'rebase') => () =>
    repo?.oid && ask({ kind, ref: fullRef(target), name: target.name, head: repo.oid, current });
  return [
    {
      label: tr('git.gitIntegrate.mergeInto', { current: current || 'HEAD' }),
      separated: true,
      disabled: busy || !!why,
      hint: why ?? undefined,
      run: request('merge'),
    },
    {
      label: tr('git.gitIntegrate.rebaseOnto', { current: current || 'HEAD' }),
      disabled: busy || !!why,
      hint: why ?? undefined,
      run: request('rebase'),
    },
  ];
}

export type CommitActions = {
  busy: boolean;
  ask: Ask;
  repo: Pick<GitViewRepo, 'branch' | 'oid' | 'progress'>;
};

/** What a commit row's menu adds to its copy actions. Every one asks first. */
export function commitActionItems(commit: GraphCommit, actions: CommitActions): MenuItem[] {
  const { busy, ask, repo } = actions;
  const ref: CommitRef = { hash: commit.hash, subject: commit.subject };
  const head = repo.oid;
  const current = repo.branch ?? 'HEAD';
  const merge = commit.parents.length > 1 ? tr('git.gitIntegrate.mergeCommitHint') : null;
  const why = blocked(repo) ?? (commit.hash === head ? tr('git.gitIntegrate.isHead') : null);
  const apply = merge ?? why;
  return [
    {
      label: tr('git.gitIntegrate.cherryPick'),
      separated: true,
      disabled: busy || !!apply,
      hint: apply ?? undefined,
      run: () => head && ask({ kind: 'cherryPick', commit: ref, head, current }),
    },
    {
      label: tr('git.gitIntegrate.revert'),
      disabled: busy || !!(merge ?? blocked(repo)),
      hint: (merge ?? blocked(repo)) || undefined,
      run: () => head && ask({ kind: 'revert', commit: ref, head, current }),
    },
    {
      label: tr('git.gitIntegrate.checkoutCommit'),
      separated: true,
      disabled: busy || !!repo.progress,
      hint: repo.progress ? tr('git.gitIntegrate.finishFirst') : undefined,
      run: () => ask({ kind: 'checkoutCommit', commit: ref }),
    },
    {
      label: tr('git.gitIntegrate.branchHere'),
      disabled: busy,
      run: () => ask({ kind: 'branchAt', commit: ref }),
    },
  ];
}

/** Git's own message for a revert, which the dialog starts with. */
export const revertMessage = (commit: CommitRef) =>
  `Revert "${commit.subject}"\n\nThis reverts commit ${commit.hash}.`;

/** The letters of an unresolved file: which side deleted it. `DU` is deleted by us. */
export function deletedSides(code: string | null | undefined) {
  return { ours: code?.[0] === 'D', theirs: code?.[1] === 'D' };
}

export type ConflictRowActions = {
  busy: boolean;
  ask: Ask;
  progress: GitProgress | null | undefined;
};

/** An unresolved file's menu: take one side whole, each named for what it really is. */
export function conflictRowItems(row: GitRow, actions: ConflictRowActions): MenuItem[] {
  if (row.group !== 'conflict') return [];
  const names = sideNames(actions.progress);
  const deleted = deletedSides(row.conflict);
  const item = (side: 'ours' | 'theirs'): MenuItem => {
    const base =
      side === 'ours' ? tr('git.gitIntegrate.takeCurrent') : tr('git.gitIntegrate.takeIncoming');
    const label = named(
      deleted[side] ? tr('git.gitIntegrate.deletesFile', { label: base }) : base,
      side === 'ours' ? names.current : names.incoming,
    );
    return {
      label,
      disabled: actions.busy || !row.readable,
      run: () => actions.ask({ kind: 'resolveSide', path: row.path, side, label }),
    };
  };
  return [{ ...item('ours'), separated: true }, item('theirs')];
}

/**
 * Stages an unresolved file. When Git still finds conflict markers in it, it asks before marking
 * it anyway; it never skips the check by itself.
 */
export async function markResolved(
  run: (action: GitAction) => Promise<GitApplyResult | null>,
  ask: Ask,
  path: string,
) {
  const result = await run({ kind: 'resolve', path, side: 'resolved', check: true });
  if (result?.kind === 'failed' && result.reason === 'markers') ask({ kind: 'markers', path });
}

/** What a paused action tells the view. */
export function pausedText(result: Extract<GitApplyResult, { kind: 'paused' }>) {
  if (result.conflicts)
    return tr('git.gitIntegrate.pausedForConflicts', { count: result.conflicts });
  return [tr('git.gitIntegrate.paused'), result.detail].filter(Boolean).join(' ');
}

/** The number of files the list shows as unresolved. */
export const conflictCount = (repo: Pick<GitViewRepo, 'entries'>) =>
  repo.entries.filter((entry) => entry.index === 'conflict').length;

const integrateKinds = new Set<GitIntegrateRequest['kind']>([
  'merge',
  'rebase',
  'cherryPick',
  'revert',
  'checkoutCommit',
  'branchAt',
  'sequence',
  'resolveSide',
  'markers',
]);
export const isIntegrateRequest = (request: GitDialogRequest): request is GitIntegrateRequest =>
  integrateKinds.has(request.kind as GitIntegrateRequest['kind']);

/** A commit as a dialog names it. */
export const commitLabel = (commit: CommitRef) => `${commit.hash.slice(0, 7)} ${commit.subject}`;

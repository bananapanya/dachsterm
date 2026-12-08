import { tr } from '../../lib/i18n';
import type { MenuItem } from '../../components/ContextMenu';
import type { AgentProgram } from '../../lib/agentResume';
import type { RunningAgent } from '../../lib/agentSessions';
import type { GitDialogRequest } from './gitWrite';

/**
 * Worktrees in the Git view (AW.6): the replies of `git_worktree_list` and `git_worktree_check`
 * (`git_worktrees.rs`), each row's state, what stops a delete, and the menus. Adding and removing
 * go through `git_apply` only when the user asks.
 */
export type WorktreeState = {
  /** As `worktree list` spells it, which is what removing one takes. */
  path: string;
  /** Short name, or null when detached. */
  branch: string | null;
  main: boolean;
  /** The worktree the view is showing. */
  current: boolean;
  locked: boolean;
  /** Its folder is gone. */
  prunable: boolean;
  /** Null when not read. */
  changes: number | null;
  /** Commits it has that the viewed HEAD lacks, and the other way round. */
  ahead: number | null;
  behind: number | null;
};
export type WorktreeList = { worktrees: WorktreeState[] };
export type WorktreeCheck = {
  changes: number | null;
  /** Folder links inside it, removed first on this PC's Windows. Relative, with `/`. */
  links: string[];
  linkCount: number;
  linkError: string | null;
};

/** How a machine writes its folders: this PC's Windows ignores case and takes either slash. */
export type PathStyle = 'windows' | 'posix';

/** What the rest of the window does for a worktree. Absent ones are not offered. */
export type WorktreeLinks = {
  /** The agent monitor's name for the machine of the view's tab. */
  machine: string | null;
  style: PathStyle;
  terminal?: (path: string) => void;
  agent?: (path: string, program: AgentProgram) => void;
  review?: (path: string) => void;
  /** The terminal tabs on this machine whose folder is inside `path`, by name. */
  tabsWithin: (path: string) => string[];
  /** The tab an agent session runs in, or the monitor. */
  goToSession: (session: RunningAgent) => void;
};

export type GitWorktreeRequest =
  /** From a branch's menu, `branch` starts the form: a new branch from it when it is checked out. */
  | { kind: 'worktreeAdd'; branch?: string; current?: boolean }
  | { kind: 'worktreeRemove'; worktree: WorktreeRow };

export type WorktreeRow = WorktreeState & {
  /** The folder's own name. */
  name: string;
  /** The monitor's sessions working inside it, when the monitor is reading. */
  agents: RunningAgent[];
};

/**
 * A folder as compared: `/` only, no slash at the end, and on Windows lower case with a drive.
 * macOS gives a Hangul name decomposed or composed depending on who wrote it, so both are composed.
 */
export function comparablePath(path: string, style: PathStyle) {
  let out = path.normalize('NFC').replace(/\\/g, '/');
  if (style === 'windows') {
    // A Git Bash tab reports `/e/work` for `E:\work`.
    const msys = /^\/([a-z])(?=\/|$)/i.exec(out);
    if (msys) out = `${msys[1]}:${out.slice(2) || '/'}`;
    out = out.toLowerCase();
  }
  return out.length > 1 ? out.replace(/\/+$/, '') : out;
}

/** Whether `path` is `folder` or inside it. */
export function isWithin(path: string, folder: string, style: PathStyle) {
  const inner = comparablePath(path, style);
  const outer = comparablePath(folder, style);
  return inner === outer || inner.startsWith(outer.endsWith('/') ? outer : `${outer}/`);
}

const folderName = (path: string) =>
  path
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop() || path;

/**
 * The rows, each with the sessions working inside it. A session in a worktree nested in another,
 * such as one under `.claude/worktrees/`, belongs to the innermost.
 */
export function worktreeRows(
  list: WorktreeList,
  agents: readonly RunningAgent[] | null,
  machine: string | null,
  style: PathStyle,
): WorktreeRow[] {
  const rows: WorktreeRow[] = list.worktrees.map((worktree) => ({
    ...worktree,
    name: folderName(worktree.path),
    agents: [],
  }));
  for (const agent of agents ?? []) {
    if (agent.machine !== machine || !agent.cwd) continue;
    const cwd = agent.cwd;
    const owner = rows
      .filter((row) => isWithin(cwd, row.path, style))
      .sort((a, b) => b.path.length - a.path.length)[0];
    owner?.agents.push(agent);
  }
  return rows;
}

/** The sessions of `machine` working in `path` or anywhere inside it. */
export const agentsWithin = (
  agents: readonly RunningAgent[] | null,
  machine: string | null,
  path: string,
  style: PathStyle,
) =>
  (agents ?? []).filter(
    (agent) => agent.machine === machine && !!agent.cwd && isWithin(agent.cwd, path, style),
  );

/** What keeps a worktree from being deleted. Listed all at once, so one look says everything. */
export type RemoveBlock =
  | { kind: 'main' }
  | { kind: 'current' }
  | { kind: 'locked' }
  | { kind: 'missing' }
  | { kind: 'changes'; count: number }
  | { kind: 'unknown' }
  | { kind: 'agents'; names: string[] }
  | { kind: 'tabs'; names: string[] }
  | { kind: 'links'; error: string };

/**
 * Why deleting `row` must wait. `check` is the reading taken when the dialog opened, and newer than
 * the row's; until it arrives the row's own count stands in. Changes that could not be read stop
 * it too: an unread change is still one.
 */
export function removeBlocks(
  row: WorktreeRow,
  check: WorktreeCheck | null,
  tabs: readonly string[],
): RemoveBlock[] {
  if (row.main) return [{ kind: 'main' }];
  const blocks: RemoveBlock[] = [];
  if (row.current) blocks.push({ kind: 'current' });
  if (row.prunable) blocks.push({ kind: 'missing' });
  if (row.locked) blocks.push({ kind: 'locked' });
  const changes = check ? check.changes : row.changes;
  if (changes === null) {
    if (check) blocks.push({ kind: 'unknown' });
  } else if (changes > 0) blocks.push({ kind: 'changes', count: changes });
  if (row.agents.length) blocks.push({ kind: 'agents', names: row.agents.map((a) => a.name) });
  if (tabs.length) blocks.push({ kind: 'tabs', names: [...tabs] });
  if (check?.linkError) blocks.push({ kind: 'links', error: check.linkError });
  return blocks;
}

export function removeBlockText(block: RemoveBlock) {
  switch (block.kind) {
    case 'main':
      return tr('git.gitWorktree.blockMain');
    case 'current':
      return tr('git.gitWorktree.blockCurrent');
    case 'locked':
      return tr('git.gitWorktree.blockLocked');
    case 'missing':
      return tr('git.gitWorktree.blockMissing');
    case 'changes':
      return tr('git.gitWorktree.blockChanges', { count: block.count });
    case 'unknown':
      return tr('git.gitWorktree.blockUnknown');
    case 'agents':
      return tr('git.gitWorktree.blockAgents', { names: block.names.join(', ') });
    case 'tabs':
      return tr('git.gitWorktree.blockTabs', { names: block.names.join(', ') });
    case 'links':
      return tr('git.gitWorktree.blockLinks', { error: block.error });
  }
}

/** Deleting the branch too is offered only when the viewed HEAD has all its commits. */
export const branchMerged = (row: WorktreeState) => !!row.branch && row.ahead === 0;

/**
 * Where a new worktree goes by default: beside the repository, named after it and the branch, so
 * `E:/src/app` and `feat/x` make `E:/src/app-feat-x`.
 */
export function defaultWorktreePath(root: string, branch: string) {
  const base = root.replace(/[\\/]+$/, '');
  const part = branch
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return part ? `${base}-${part}` : '';
}

/** The local branches no worktree has checked out, which a new worktree can take. */
export function freeBranches(refs: readonly string[], taken: readonly (string | null)[]) {
  const used = new Set(taken.filter(Boolean));
  return refs.flatMap((ref) => {
    if (!ref.startsWith('refs/heads/')) return [];
    const name = ref.slice('refs/heads/'.length);
    return used.has(name) || used.has(ref) ? [] : [name];
  });
}

export const agentPrograms: readonly AgentProgram[] = ['claude', 'codex'];
export const agentProgramNames: Record<AgentProgram, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
};
/** The most sessions a row's menu offers to go to one by one. */
const maxSessionItems = 5;

type Ask = (request: GitDialogRequest) => void;

export type WorktreeMenuActions = {
  busy: boolean;
  links: WorktreeLinks | undefined;
  copy: (text: string) => void;
  ask: Ask;
};

/** A worktree row's menu. A folder that is gone has nothing to open. */
export function worktreeItems(row: WorktreeRow, actions: WorktreeMenuActions): MenuItem[] {
  const { links } = actions;
  const items: MenuItem[] = [];
  if (!row.prunable) {
    const { terminal, agent, review } = links ?? {};
    if (terminal)
      items.push({ label: tr('git.gitWorktree.openTerminal'), run: () => terminal(row.path) });
    if (agent)
      for (const program of agentPrograms)
        items.push({
          label: tr('git.gitWorktree.startAgent', { agent: agentProgramNames[program] }),
          run: () => agent(row.path, program),
        });
    if (review)
      items.push({ label: tr('git.gitWorktree.reviewChanges'), run: () => review(row.path) });
  }
  items.push({
    label: tr('git.gitWorktree.copyPath'),
    separated: items.length > 0,
    run: () => actions.copy(row.path),
  });
  if (links)
    row.agents.slice(0, maxSessionItems).forEach((session, index) =>
      items.push({
        label: tr('git.gitWorktree.goToSession', { name: session.name }),
        separated: index === 0,
        run: () => links.goToSession(session),
      }),
    );
  if (!row.main)
    items.push({
      label: tr('git.gitWorktree.remove'),
      separated: true,
      danger: true,
      disabled: actions.busy || row.current,
      hint: row.current ? tr('git.gitWorktree.blockCurrent') : undefined,
      run: () => actions.ask({ kind: 'worktreeRemove', worktree: row }),
    });
  return items;
}

/** The group head's menu, and the item a branch's menu adds. */
export const addWorktreeItem = (
  ask: Ask,
  busy: boolean,
  branch?: { name: string; current: boolean },
): MenuItem => ({
  label: tr('git.gitWorktree.add'),
  disabled: busy,
  run: () => ask({ kind: 'worktreeAdd', branch: branch?.name, current: branch?.current }),
});

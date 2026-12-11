import type { GraphCommit } from './commitGraphModel';
import type { GitRepo } from './gitStatus';

/** The branch's upstream and how far apart the two are, as Git status reports them. */
export type SyncSide = Pick<GitRepo, 'upstream' | 'ahead' | 'behind'>;

/**
 * Where the branch stands against its upstream, as the one action that brings them together:
 * commits only upstream are pulled, commits only here are pushed, both mean pull then push.
 * Nothing to do, or no upstream, is `null`: the header shows a state only when there is one.
 */
export type SyncState =
  | { kind: 'pull'; upstream: string; behind: number }
  | { kind: 'push'; upstream: string; ahead: number }
  | { kind: 'sync'; upstream: string; ahead: number; behind: number };

export function syncState(repo: SyncSide | null): SyncState | null {
  if (!repo?.upstream) return null;
  const { upstream, ahead, behind } = repo;
  if (ahead && behind) return { kind: 'sync', upstream, ahead, behind };
  if (behind) return { kind: 'pull', upstream, behind };
  if (ahead) return { kind: 'push', upstream, ahead };
  return null;
}

/** A commit only the upstream has (to pull), or only this branch has (to push). */
export type SyncMark = 'incoming' | 'outgoing';

/** The commits a list reaches from `start` by parents, within the list. */
function reach(start: string, parents: ReadonlyMap<string, readonly string[]>) {
  const seen = new Set<string>();
  const todo = [start];
  for (let hash = todo.pop(); hash !== undefined; hash = todo.pop()) {
    if (seen.has(hash) || !parents.has(hash)) continue;
    seen.add(hash);
    todo.push(...parents.get(hash)!);
  }
  return seen;
}

/**
 * Which listed commits are incoming and which outgoing, worked out from the graph itself: HEAD's
 * row and the upstream's pill mark the two tips. The list is `--topo-order`, so every commit
 * between a tip and the point the two sides share is listed before that point, and a cut list
 * still marks those correctly. Either tip missing from the list marks nothing.
 */
export function syncMarks(
  commits: readonly Pick<GraphCommit, 'hash' | 'parents' | 'refs'>[],
  upstream: string | null | undefined,
): Map<string, SyncMark> {
  const marks = new Map<string, SyncMark>();
  if (!upstream) return marks;
  const head = commits.find((commit) => commit.refs.some((item) => item.current));
  const tip = commits.find((commit) =>
    commit.refs.some((item) => item.kind === 'remote' && item.name === upstream),
  );
  if (!head || !tip || head.hash === tip.hash) return marks;
  const parents = new Map(commits.map((commit) => [commit.hash, commit.parents]));
  const ours = reach(head.hash, parents);
  const theirs = reach(tip.hash, parents);
  for (const commit of commits) {
    if (theirs.has(commit.hash) && !ours.has(commit.hash)) marks.set(commit.hash, 'incoming');
    else if (ours.has(commit.hash) && !theirs.has(commit.hash)) marks.set(commit.hash, 'outgoing');
  }
  return marks;
}

/** Where a band naming a run of incoming or outgoing commits goes: before the run's first row. */
export function syncBands(
  commits: readonly Pick<GraphCommit, 'hash'>[],
  marks: ReadonlyMap<string, SyncMark>,
): Map<number, SyncMark> {
  const bands = new Map<number, SyncMark>();
  const placed = new Set<SyncMark>();
  commits.forEach((commit, index) => {
    const mark = marks.get(commit.hash);
    if (!mark || placed.has(mark)) return;
    placed.add(mark);
    bands.set(index, mark);
  });
  return bands;
}

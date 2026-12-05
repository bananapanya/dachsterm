import { useEffect, useSyncExternalStore } from 'react';
import { sameSource, type Source } from '../../lib/source';
import type { GitProgress } from './gitIntegrate';
import { gitPath, inside } from './gitStatus';

/**
 * The repositories the Git view has shown, with what is in progress in each (GV.8). A file tab's
 * conflict buttons read it to name the two sides and to find the repository for `compare`; the
 * Git view is the only part that asks Git, so the tab asks nothing itself.
 */
export type ConflictRepo = { source: Source; root: string; progress: GitProgress | null };

const maxRepos = 20;
let repos: ConflictRepo[] = [];
let version = 0;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The newest answer for a repository replaces the older one. */
export function publishConflictRepo(repo: ConflictRepo) {
  const root = gitPath(repo.root);
  const same = (item: ConflictRepo) => sameSource(item.source, repo.source) && item.root === root;
  const old = repos.find(same);
  if (old && JSON.stringify(old.progress) === JSON.stringify(repo.progress)) return;
  repos = [{ ...repo, root }, ...repos.filter((item) => !same(item))].slice(0, maxRepos);
  version++;
  listeners.forEach((listener) => listener());
}

/** The innermost known repository holding `path`, and the path relative to its root. */
export function conflictRepoOf(source: Source, path: string) {
  const file = gitPath(path);
  const repo = repos
    .filter((item) => sameSource(item.source, source) && inside(file, item.root))
    .sort((a, b) => b.root.length - a.root.length)[0];
  if (!repo || file === repo.root) return null;
  const start = repo.root.endsWith('/') ? repo.root.length : repo.root.length + 1;
  return { ...repo, path: file.slice(start) };
}

export function useConflictRepo(source: Source, path: string) {
  useSyncExternalStore(subscribe, () => version);
  return conflictRepoOf(source, path);
}

/** Keeps the store up to date with what a Git view shows. */
export function usePublishConflictRepo(
  source: Source | null | undefined,
  root: string | undefined,
  progress: GitProgress | null | undefined,
) {
  const key = JSON.stringify(progress ?? null);
  useEffect(() => {
    if (source && root)
      publishConflictRepo({ source, root, progress: JSON.parse(key) as GitProgress | null });
  }, [source, root, key]);
}

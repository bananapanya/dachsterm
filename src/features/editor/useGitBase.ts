import { useEffect, useState } from 'react';
import type { EditorAddonProps } from '../../lib/editorLines';
import { subscribeGitChanges } from '../../lib/gitChanges';
import { call } from '../../lib/ipc';
import { sameSource } from '../../lib/source';
import type { GitFileDiff } from './gitFileDiff';
import { comparable } from './lineChanges';

/** Where a file sits in its repository (`git_diff/place.rs`). */
export type FilePlace =
  { kind: 'repo'; root: string; path: string } | { kind: 'outside' } | { kind: 'noGit' };
type RepoPlace = Extract<FilePlace, { kind: 'repo' }>;

/** Git's copy of a file in the index and the saved file, as the change marks compare them. */
export type GitBase = {
  root: string;
  /** Relative to the root. */
  path: string;
  /** Both sides with their hashes, which `git_apply` checks before it changes anything. */
  diff: GitFileDiff;
  base: string[];
  disk: string[];
};

type Read = { key: string; base: GitBase | null };

/**
 * Git's copy of the file (GV.2): where the file is in its repository once, then the index's copy
 * when the tab opens, after each save and when the Git view changes that repository. Typing never
 * runs Git. Null when there is nothing to compare: off, an FTP file, outside a repository, not
 * in the index (untracked, ignored or in conflict), binary, too large, or unreadable.
 */
export function useGitBase(
  { source, path, encoding, saves }: EditorAddonProps,
  shown: boolean,
): { base: GitBase | null; reading: boolean } {
  const on = shown && source.kind !== 'ftp';
  const placeKey = JSON.stringify([source, path]);
  const [place, setPlace] = useState<{ key: string; repo: RepoPlace | null } | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    call<FilePlace>('git_file_place', { source, path }).then(
      (found) => live && setPlace({ key: placeKey, repo: found.kind === 'repo' ? found : null }),
      // A lost connection or a folder that cannot be entered: the file simply has no marks.
      () => live && setPlace({ key: placeKey, repo: null }),
    );
    return () => {
      live = false;
    };
    // `placeKey` names the source and the path.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, placeKey]);
  const repo = place?.key === placeKey ? place.repo : null;

  const [again, setAgain] = useState(0);
  const [read, setRead] = useState<Read | null>(null);
  const readKey = JSON.stringify([repo, encoding, saves, again]);
  useEffect(() => {
    if (!on || !repo) return;
    let live = true;
    call<GitFileDiff>('git_file_diff', {
      source,
      folder: repo.root,
      path: repo.path,
      oldPath: null,
      compare: { kind: 'indexWorktree', deleted: false },
    }).then(
      (diff) => {
        if (!live) return;
        const sides = comparable(diff, encoding);
        setRead({
          key: readKey,
          base: sides && { root: repo.root, path: repo.path, diff, ...sides },
        });
      },
      () => live && setRead({ key: readKey, base: null }),
    );
    return () => {
      live = false;
    };
    // `readKey` names every other input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, readKey]);

  // A stage or a commit in the Git view, or chosen lines applied anywhere, change the index.
  const root = repo?.root ?? null;
  useEffect(() => {
    if (!on || !root) return;
    return subscribeGitChanges((change) => {
      if (change.kind === 'index' && change.root === root && sameSource(change.source, source))
        setAgain((count) => count + 1);
    });
  }, [on, root, source]);

  if (!on || !repo) return { base: null, reading: false };
  if (read?.key === readKey) return { base: read.base, reading: false };
  // What was read before stays while the copy is read again; acting waits for the new one.
  return { base: read?.base ?? null, reading: true };
}

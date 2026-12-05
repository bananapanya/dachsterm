import { useSyncExternalStore } from 'react';
import { FilePane } from '../features/editor/FilePane';
import { GitChanges } from '../features/editor/GitChanges';
import { GitDiffPane } from '../features/editor/GitDiffPane';
import { diffTabTitle, type GitDiffTarget } from '../features/editor/gitFileDiff';
import { useFileDirty } from '../features/editor/fileDocuments';
import { GitBlame, type OpenBlameFile } from '../features/git/GitBlameAddon';
import { GitConflicts, type OpenConflictSides } from '../features/git/GitConflictAddon';
import type { TerminalSession } from '../features/terminal/session';
import type { Source } from '../lib/source';
import { PlainTab } from './GroupTabBar';
import { tabKey } from './workspaceLayout';
import type { DocumentRef } from './workspaceTabs';

// A file or diff tab's header and body, for `useFileTabs`.

/** The terminal a file tab was opened from. A document from the tools menu has none. */
export type FileOwner =
  { kind: 'terminal'; sessionTabId: string; connectionId: string } | { kind: 'none' };

/** A file open in a tab, and who it belongs to. */
export type FileTab = {
  id: string;
  source: Source;
  path: string;
  name: string;
  owner: FileOwner;
  /** Present on a diff tab: what its two sides are. */
  diff?: GitDiffTarget;
};

export const refOf = (file: FileTab): DocumentRef => ({
  kind: file.diff ? 'diff' : 'file',
  id: file.id,
});
export const keyOf = (file: FileTab) => tabKey(refOf(file));
export const titleOf = (file: FileTab) =>
  file.diff ? diffTabTitle(file.name, file.diff.compare) : file.name;
const noSubscribe = () => () => {};
const noStatus = () => undefined;

export function FileCell({
  file,
  owner,
  pin,
  renamed,
  openCommitFile,
  openSides,
}: {
  file: FileTab;
  owner?: TerminalSession;
  pin: () => void;
  renamed: (path: string) => void;
  /** Opens a file of the commit a line came from (GV.3). */
  openCommitFile: OpenBlameFile;
  /** Opens an unresolved file's two sides side by side (GV.8). */
  openSides: OpenConflictSides;
}) {
  const snapshot = useSyncExternalStore(
    owner?.subscribe ?? noSubscribe,
    owner?.snapshot ?? noStatus,
  );
  // A tab with no terminal has no connection to lose, and a local file does not depend on the
  // terminal. A server file needs the very connection it came from: a reconnected tab has a new one.
  const live =
    file.owner.kind === 'none' ||
    file.source.kind === 'local' ||
    (owner?.connectionId === file.owner.connectionId && snapshot?.status === 'connected');
  if (file.diff)
    return (
      <GitDiffPane
        id={file.id}
        source={file.source}
        target={file.diff}
        path={file.path}
        name={file.name}
        live={live}
        pin={pin}
      />
    );
  return (
    <FilePane
      id={file.id}
      source={file.source}
      path={file.path}
      name={file.name}
      live={live}
      profileId={owner?.profile.id}
      pin={pin}
      renamed={renamed}
      addons={(props) => (
        <>
          <GitBlame {...props} openCommitFile={openCommitFile} />
          <GitConflicts {...props} openSides={openSides} />
          <GitChanges {...props} />
        </>
      )}
    />
  );
}

export function FileTabHeader({
  file,
  italic,
  active,
  select,
  close,
  pin,
}: {
  file: FileTab;
  italic?: boolean;
  active: boolean;
  select: () => void;
  close: () => void;
  pin: () => void;
}) {
  const dirty = useFileDirty(file.id);
  return (
    <PlainTab
      tabKey={keyOf(file)}
      title={titleOf(file)}
      hint={file.path}
      italic={italic}
      dirty={dirty}
      active={active}
      select={select}
      close={close}
      onDoubleClick={pin}
    />
  );
}

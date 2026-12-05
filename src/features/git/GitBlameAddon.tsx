import { useCallback, useState } from 'react';
import type { EditorAddonProps } from '../../lib/editorLines';
import { BlameCommitCard } from './BlameCommitCard';
import type { CommitFileOrigin } from './commitGraphModel';
import type { BlameCommit } from './gitBlame';
import type { DiffFile } from './gitDiff';
import { useGitBlame } from './useGitBlame';

type OpenCard = { commit: BlameCommit; root: string; anchor: DOMRect };

export type OpenBlameFile = (
  file: DiffFile,
  origin: CommitFileOrigin,
  root: string,
  pinned: boolean,
) => void;

/** Line authors added to a file tab's editor, and the card of the commit the user asked about. */
export function GitBlame({
  openCommitFile,
  ...props
}: EditorAddonProps & { openCommitFile: OpenBlameFile }) {
  const [card, setCard] = useState<OpenCard | null>(null);
  const openCommit = useCallback(
    (commit: BlameCommit, root: string, anchor: DOMRect) => setCard({ commit, root, anchor }),
    [],
  );
  const close = useCallback(() => setCard(null), []);
  useGitBlame(props, openCommit);
  return (
    card && (
      <BlameCommitCard
        key={card.commit.hash}
        source={props.source}
        root={card.root}
        commit={card.commit}
        anchor={card.anchor}
        openFile={(file, origin, pinned) => openCommitFile(file, origin, card.root, pinned)}
        close={close}
      />
    )
  );
}

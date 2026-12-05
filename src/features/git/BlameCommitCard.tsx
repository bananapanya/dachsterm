import { richText, tr, getLocale } from '../../lib/i18n';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { anchorBelow, ContextMenu, type MenuPoint } from '../../components/ContextMenu';
import { Icon } from '../../components/Icon';
import { call, errorText } from '../../lib/ipc';
import type { Source } from '../../lib/source';
import { commitMessage, fileTotals, placeCard, relativeTime } from './commitCard';
import { DetailBody } from './CommitGraphParts';
import type { CommitFileOrigin } from './commitGraphModel';
import type { BlameCommit } from './gitBlame';
import type { DiffFile } from './gitDiff';
import { useCommitDetail } from './useCommitGraph';
import './commitGraph.css';
import './gitView.css';

type FileMenu = { file: DiffFile; at: MenuPoint };

/**
 * The commit a line of a file tab comes from (GV.3): the commit graph's card and its changed files,
 * which open as diff tabs. It stays until Escape, a press outside it, or a file is opened.
 */
export function BlameCommitCard({
  source,
  root,
  commit,
  anchor,
  openFile,
  close,
}: {
  source: Source;
  root: string;
  commit: BlameCommit;
  anchor: DOMRect;
  openFile: (file: DiffFile, origin: CommitFileOrigin, pinned: boolean) => void;
  close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { details, load } = useCommitDetail(source, root);
  const [menu, setMenu] = useState<FileMenu | null>(null);
  const [note, setNote] = useState('');
  const state = details.get(commit.hash);
  const detail = state?.kind === 'ready' ? state.detail : null;
  useEffect(() => load(commit.hash), [load, commit.hash]);
  useLayoutEffect(() => {
    const card = ref.current!;
    const place = placeCard(
      anchor,
      { width: card.offsetWidth, height: card.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    card.style.left = `${place.x}px`;
    card.style.top = `${place.y}px`;
  }, [anchor, detail]);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.target as Element;
      // The file menu is drawn outside the card.
      if (!ref.current?.contains(target) && !target.closest?.('[role="menu"]')) close();
    };
    // The editor keeps the focus, so Escape is heard on the window.
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[role="menu"]')) close();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [close]);

  const origin: CommitFileOrigin = { hash: commit.hash, parent: detail?.parents[0] ?? null };
  const open = (file: DiffFile, pinned: boolean) => {
    if (!file.readable) return;
    openFile(file, origin, pinned);
    close();
  };
  const { body, coAuthors } = commitMessage(detail?.message ?? commit.summary);
  const totals = detail && detail.files.length > 0 ? fileTotals(detail.files) : null;
  const when = new Date(commit.time * 1000).toLocaleString(getLocale());
  return createPortal(
    <div
      ref={ref}
      className="git-commit-card git-blame-card"
      role="dialog"
      aria-label={tr('git.blame.commitDetails')}
    >
      <p className="git-commit-card-who">
        <strong>{commit.author}</strong>
        <span>
          {relativeTime(commit.time)} ({when})
        </span>
      </p>
      {coAuthors.map((name) => (
        <p key={name} className="git-commit-card-co">
          {name} <span>{tr('git.commitHoverCard.coAuthor')}</span>
        </p>
      ))}
      <p className="git-commit-card-message">{body}</p>
      {totals && (
        <p className="git-commit-card-stat">
          {richText('git.commitHoverCard.fileChanged', { value1: totals.files.toLocaleString() })}
          <span data-change="added"> +{totals.added.toLocaleString()}</span>
          <span data-change="deleted"> −{totals.removed.toLocaleString()}</span>
          {detail?.truncated && tr('git.commitHoverCard.partial')}
        </p>
      )}
      <DetailBody
        state={state}
        open={open}
        menu={(file, at) => setMenu({ file, at: at instanceof HTMLElement ? anchorBelow(at) : at })}
      />
      {note && <p className="git-view-note git-view-error">{note}</p>}
      <div className="git-commit-card-foot">
        <code>{commit.hash.slice(0, 7)}</code>
        <button
          type="button"
          className="git-view-tool"
          aria-label={tr('git.commitHoverCard.copyHash')}
          data-tip={tr('git.commitHoverCard.copyFullHash', { hash: commit.hash })}
          onClick={() =>
            void call('clipboard_write_text', { text: commit.hash }).catch((e: unknown) =>
              setNote(errorText(e)),
            )
          }
        >
          <Icon name="copy" size={13} />
        </button>
      </div>
      {menu && (
        <ContextMenu
          label={tr('git.commitGraphList.workspace2', { path: menu.file.path })}
          at={menu.at}
          close={() => setMenu(null)}
          items={[
            {
              label: tr('git.commitGraphList.openDiffView'),
              disabled: !menu.file.readable,
              run: () => open(menu.file, true),
            },
          ]}
        />
      )}
    </div>,
    document.body,
  );
}

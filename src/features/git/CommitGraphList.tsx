import { tr } from '../../lib/i18n';
import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  anchorBelow,
  ContextMenu,
  isMenuKey,
  type MenuItem,
  type MenuPoint,
} from '../../components/ContextMenu';
import { call, errorText } from '../../lib/ipc';
import type { Source } from '../../lib/source';
import { Icon } from '../../components/Icon';
import {
  CommitGraphBand,
  CommitGraphDetail,
  CommitGraphLanes,
  CommitGraphRefLine,
  CommitRefPill,
} from './CommitGraphParts';
import { CommitHoverCard } from './CommitHoverCard';
import { commitMenuItems } from './commitGraphMenu';
import {
  graphStep,
  layoutGraph,
  rowRefs,
  type CommitFileOrigin,
  type GraphCommit,
  type GraphRef,
  type GraphRow,
} from './commitGraphModel';
import type { DiffFile } from './gitDiff';
import type { CommitActions } from './gitIntegrate';
import { syncBands, syncMarks, type SyncMark, type SyncSide } from './gitSync';
import { refTargetOf, type RefMenu } from './gitManage';
import { repoFilePath } from './gitViewModel';
import { useCommitDetail, type DetailState } from './useCommitGraph';
import { useCommitHover } from './useCommitHover';

const maxPills = 3;

/** A pill's right click opens its branch's or tag's menu instead of the commit's. */
function RefPills({ refs, refMenu }: { refs: GraphRef[]; refMenu?: RefMenu }) {
  if (!refs.length) return null;
  const pills = rowRefs(refs);
  const rest = pills.slice(maxPills);
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    const pill = (event.target as Element).closest('.git-graph-ref');
    const index = pill ? [...event.currentTarget.children].indexOf(pill) : -1;
    const item = index >= 0 && index < maxPills ? pills[index]?.item : undefined;
    const target = item && refTargetOf(item);
    if (!target || !refMenu) return;
    event.preventDefault();
    event.stopPropagation();
    refMenu(target, { x: event.clientX, y: event.clientY });
  };
  return (
    <span className="git-graph-refs" onContextMenu={onContextMenu}>
      {pills.slice(0, maxPills).map((pill) => (
        <CommitRefPill
          key={`${pill.item.kind}:${pill.item.name}`}
          item={pill.item}
          remote={pill.remote}
          named={pill.named}
        />
      ))}
      {rest.length > 0 && (
        <span className="git-graph-ref" title={rest.map((pill) => pill.item.name).join(', ')}>
          +{rest.length}
        </span>
      )}
    </span>
  );
}

type RowHandlers = {
  toggle: (hash: string) => void;
  commitMenu: (commit: GraphCommit, at: MenuPoint | HTMLElement) => void;
  hoverStart: (commit: GraphCommit, element: HTMLElement) => void;
  hoverEnd: () => void;
  hoverClose: () => void;
  openFile: (file: DiffFile, commit: GraphCommit, pinned: boolean) => void;
  fileMenu: (file: DiffFile, at: MenuPoint | HTMLElement) => void;
  refMenu?: RefMenu;
};

function Row({
  commit,
  row,
  columns,
  step,
  first,
  opened,
  detail,
  sync,
  on,
}: {
  commit: GraphCommit;
  row: GraphRow;
  columns: number;
  step: number;
  first: boolean;
  opened: boolean;
  /** Only the upstream has it, or only this branch does. */
  sync: SyncMark | undefined;
  detail: DetailState | undefined;
  on: RowHandlers;
}) {
  const current = commit.refs.some((item) => item.current);
  return (
    <li>
      <div
        className="git-graph-row"
        data-git-row=""
        data-git-head={current || undefined}
        data-sync={sync}
        role="button"
        aria-expanded={opened}
        tabIndex={first ? 0 : -1}
        onClick={() => {
          on.hoverClose();
          on.toggle(commit.hash);
        }}
        onContextMenu={(event: MouseEvent) => {
          event.preventDefault();
          on.hoverClose();
          on.commitMenu(commit, { x: event.clientX, y: event.clientY });
        }}
        onKeyDown={(event) => {
          if (isMenuKey(event)) {
            event.preventDefault();
            on.hoverClose();
            on.commitMenu(commit, event.currentTarget);
          } else if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            on.hoverClose();
            on.toggle(commit.hash);
          }
        }}
        onPointerEnter={(event) => on.hoverStart(commit, event.currentTarget)}
        onPointerLeave={on.hoverEnd}
        onFocus={(event) => {
          // A mouse has already asked by hovering; this is for the arrow keys.
          if (event.currentTarget.matches(':focus-visible'))
            on.hoverStart(commit, event.currentTarget);
        }}
        onBlur={on.hoverEnd}
      >
        <CommitGraphLanes row={row} columns={columns} step={step} current={current} />
        {sync && (
          <span className="git-graph-sync" title={syncRowText[sync]}>
            <Icon name={sync === 'incoming' ? 'gitPull' : 'gitPush'} size={12} />
          </span>
        )}
        <span className="git-graph-subject">{commit.subject}</span>
        {commit.refs.length > 0 && (
          <CommitGraphRefLine row={row} columns={columns} step={step}>
            <RefPills refs={commit.refs} refMenu={on.refMenu} />
          </CommitGraphRefLine>
        )}
      </div>
      {opened && (
        <CommitGraphDetail
          row={row}
          columns={columns}
          step={step}
          state={detail}
          open={(file, pinned) => on.openFile(file, commit, pinned)}
          menu={on.fileMenu}
        />
      )}
    </li>
  );
}

const syncRowText: Record<SyncMark, string> = {
  get incoming() {
    return tr('git.gitSync.incomingRow');
  },
  get outgoing() {
    return tr('git.gitSync.outgoingRow');
  },
};

function bandLabel(mark: SyncMark, upstream: SyncSide) {
  const name = upstream.upstream ?? '';
  return mark === 'incoming'
    ? tr('git.gitSync.incomingBand', { count: upstream.behind, upstream: name })
    : tr('git.gitSync.outgoingBand', { count: upstream.ahead, upstream: name });
}

type OpenMenu = { at: MenuPoint; label: string; items: MenuItem[] };

/** The commits, each opening to the files it changed. A file opens the commit's diff in a tab. */
export function CommitList({
  commits,
  source,
  folder,
  upstream,
  notice,
  openFile,
  refMenu,
  commitActions,
}: {
  commits: GraphCommit[];
  source: Source;
  folder: string;
  /** Marks the commits to pull and to push. */
  upstream?: SyncSide;
  notice: (text: string) => void;
  openFile: (file: DiffFile, origin: CommitFileOrigin, pinned: boolean) => void;
  refMenu?: RefMenu;
  /** What a commit's menu can do to the repository (GV.6). Absent, it only copies. */
  commitActions?: CommitActions;
}) {
  const { rows, columns } = useMemo(() => layoutGraph(commits), [commits]);
  const step = graphStep(columns);
  const upstreamName = upstream?.upstream;
  const marks = useMemo(() => syncMarks(commits, upstreamName), [commits, upstreamName]);
  const bands = useMemo(() => syncBands(commits, marks), [commits, marks]);
  const { opened, details, toggle, load } = useCommitDetail(source, folder);
  const { hover, show, keep, hide, close } = useCommitHover<GraphCommit>();
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const hovered = hover?.item.hash;
  useEffect(() => {
    if (hovered) load(hovered);
  }, [hovered, load]);
  // A listener and not a prop: a re-render per scroll event is too much for a thousand rows.
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const scroller = list.current?.closest('.git-graph-body');
    scroller?.addEventListener('scroll', close, { passive: true });
    return () => scroller?.removeEventListener('scroll', close);
  }, [close]);

  const copy = (text: string) =>
    void call('clipboard_write_text', { text }).catch((e) => notice(errorText(e)));
  const point = (at: MenuPoint | HTMLElement) => (at instanceof HTMLElement ? anchorBelow(at) : at);
  const originOf = (commit: GraphCommit): CommitFileOrigin => ({
    hash: commit.hash,
    parent: commit.parents[0] ?? null,
  });
  const openedCommit = commits.find((commit) => commit.hash === opened);
  const on: RowHandlers = {
    toggle,
    refMenu,
    commitMenu: (commit, at) =>
      setMenu({
        at: point(at),
        label: tr('git.commitGraphList.workspace', { subject: commit.subject }),
        items: commitMenuItems(commit, copy, commitActions),
      }),
    hoverStart: show,
    hoverEnd: hide,
    hoverClose: close,
    openFile: (file, commit, pinned) => openFile(file, originOf(commit), pinned),
    fileMenu: (file, at) =>
      setMenu({
        at: point(at),
        label: tr('git.commitGraphList.workspace2', { path: file.path }),
        items: [
          {
            label: tr('git.commitGraphList.openDiffView'),
            disabled: !file.readable || !openedCommit,
            run: () => openedCommit && openFile(file, originOf(openedCommit), true),
          },
          {
            label: tr('git.commitGraphList.copyPath'),
            disabled: !file.readable,
            run: () => copy(repoFilePath(folder, file.path)),
          },
        ],
      }),
  };
  return (
    <>
      <ul className="git-list" ref={list}>
        {commits.map((commit, index) => {
          const band = upstream && bands.get(index);
          return (
            <Fragment key={commit.hash}>
              {band && (
                <CommitGraphBand
                  above={rows[index - 1]}
                  columns={columns}
                  step={step}
                  mark={band}
                  label={bandLabel(band, upstream)}
                />
              )}
              <Row
                commit={commit}
                row={rows[index]!}
                columns={columns}
                step={step}
                first={index === 0}
                opened={opened === commit.hash}
                detail={details.get(commit.hash)}
                sync={marks.get(commit.hash)}
                on={on}
              />
            </Fragment>
          );
        })}
      </ul>
      {menu && (
        <ContextMenu
          at={menu.at}
          label={menu.label}
          close={() => setMenu(null)}
          items={menu.items}
        />
      )}
      {hover && (
        <CommitHoverCard
          key={hover.item.hash}
          commit={hover.item}
          rect={hover.rect}
          state={details.get(hover.item.hash)}
          copy={copy}
          keep={keep}
          hide={hide}
          close={close}
        />
      )}
    </>
  );
}

import { tr } from '../../lib/i18n';
import type { MouseEvent } from 'react';
import { isMenuKey, type MenuPoint } from '../../components/ContextMenu';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import { Icon, type IconName } from '../../components/Icon';
import { changeLabel, changeMark, type DiffFile } from './gitDiff';
import {
  graphRowHeight,
  graphX,
  laneColor,
  openLanes,
  rowPaths,
  type GraphRef,
  type GraphRow,
} from './commitGraphModel';
import type { SyncMark } from './gitSync';
import { splitPath } from './gitViewModel';
import type { DetailState } from './useCommitGraph';

const laneStyle = (color: number) => ({ stroke: laneColor(color) });
const dotRadius = 3;

/** One row's slice of the graph. The rows line up into the whole picture. */
export function CommitGraphLanes({
  row,
  columns,
  step,
  current,
}: {
  row: GraphRow;
  columns: number;
  step: number;
  /** HEAD is here: drawn as a ring so it does not depend on color. */
  current: boolean;
}) {
  const x = graphX(row.column, step);
  const y = graphRowHeight / 2;
  return (
    <svg
      className="git-graph-lanes"
      width={columns * step}
      height={graphRowHeight}
      aria-hidden="true"
    >
      {rowPaths(row, step).map((path, index) => (
        <path key={index} d={path.d} style={laneStyle(path.color)} />
      ))}
      <circle
        className="git-graph-dot"
        data-merge={row.merge || undefined}
        data-current={current || undefined}
        cx={x}
        cy={y}
        r={dotRadius}
        style={{ '--git-lane': laneColor(row.color) } as React.CSSProperties}
      />
    </svg>
  );
}

const refLabel: Record<GraphRef['kind'], string> = {
  get head() {
    return tr('git.commitGraphParts.detachedHead');
  },
  get branch() {
    return tr('git.commitGraphParts.branch');
  },
  get remote() {
    return tr('git.commitGraphParts.remoteBranch');
  },
  get tag() {
    return tr('git.commitGraphParts.tag');
  },
};
const refIcon: Record<GraphRef['kind'], IconName> = {
  head: 'target',
  branch: 'branch',
  remote: 'cloud',
  tag: 'tag',
};

/**
 * A reference as a pill. `remote` is the remote branch of the same name at this commit, shown as a
 * cloud after the name; a named pill gives way first when the row is narrow.
 */
export function CommitRefPill({
  item,
  remote,
  named,
}: {
  item: GraphRef;
  remote?: GraphRef;
  named: boolean;
}) {
  const own = `${refLabel[item.kind]} ${item.name}`;
  const label = remote ? `${own} · ${refLabel.remote} ${remote.name}` : own;
  return (
    <span
      className="git-graph-ref"
      data-kind={item.kind}
      data-current={item.current || undefined}
      data-named={named || undefined}
      title={label}
      aria-label={label}
    >
      <Icon name={item.current ? 'target' : refIcon[item.kind]} size={11} />
      {named && <span className="git-graph-ref-name">{item.name}</span>}
      {remote && <Icon name={refIcon.remote} size={11} />}
    </span>
  );
}

/**
 * A commit's branches and tags on a line of their own under its subject, so a narrow sidebar
 * still shows their names. The lanes run on beside them.
 */
export function CommitGraphRefLine({
  row,
  columns,
  step,
  children,
}: {
  row: GraphRow;
  columns: number;
  step: number;
  children: React.ReactNode;
}) {
  return (
    <span
      className="git-graph-refline"
      style={{ '--git-lanes': `${columns * step}px` } as React.CSSProperties}
    >
      <Rail row={row} columns={columns} step={step} />
      {children}
    </span>
  );
}

const bandIcon: Record<SyncMark, IconName> = { incoming: 'gitPull', outgoing: 'gitPush' };

/**
 * A line naming the run of incoming or outgoing commits that starts under it. The lanes of the row
 * above run on beside it; the first row has none above.
 */
export function CommitGraphBand({
  above,
  columns,
  step,
  mark,
  label,
}: {
  above: GraphRow | undefined;
  columns: number;
  step: number;
  mark: SyncMark;
  label: string;
}) {
  return (
    <li
      className="git-graph-band"
      data-sync={mark}
      style={{ '--git-lanes': `${columns * step}px` } as React.CSSProperties}
    >
      {above && <Rail row={above} columns={columns} step={step} />}
      <Icon name={bandIcon[mark]} size={12} />
      <span className="git-graph-band-label">{label}</span>
    </li>
  );
}

/** The lanes that continue past an opened commit, so the graph is not cut there. */
function Rail({ row, columns, step }: { row: GraphRow; columns: number; step: number }) {
  return (
    <svg className="git-graph-rail" width={columns * step} height="100%" aria-hidden="true">
      {openLanes(row).map((lane) => (
        <line
          key={`${lane.column}:${lane.color}`}
          x1={graphX(lane.column, step)}
          x2={graphX(lane.column, step)}
          y1="0"
          y2="100%"
          style={laneStyle(lane.color)}
        />
      ))}
    </svg>
  );
}

function CommitFile({
  file,
  open,
  menu,
}: {
  file: DiffFile;
  open: (file: DiffFile, pinned: boolean) => void;
  menu: (file: DiffFile, at: MenuPoint | HTMLElement) => void;
}) {
  const { name, folder } = splitPath(file.path);
  const openIt = (pinned: boolean) => {
    if (file.readable) open(file, pinned);
  };
  return (
    <li
      className="git-row"
      data-git-row=""
      tabIndex={-1}
      title={`${file.oldPath ? `${file.oldPath} → ` : ''}${file.path} · ${changeLabel[file.change]}`}
      onClick={() => openIt(false)}
      onDoubleClick={() => openIt(true)}
      onContextMenu={(event: MouseEvent) => {
        event.preventDefault();
        menu(file, { x: event.clientX, y: event.clientY });
      }}
      onKeyDown={(event) => {
        if (isMenuKey(event)) {
          event.preventDefault();
          menu(file, event.currentTarget);
        } else if (event.key === 'Enter') {
          event.preventDefault();
          openIt(false);
        }
      }}
    >
      <FileTypeIcon name={name} />
      <span className="git-row-name">{name}</span>
      {folder && <span className="git-row-folder">{folder}</span>}
      <span className="git-row-mark" data-change={file.change}>
        {changeMark[file.change]}
      </span>
    </li>
  );
}

/** The files of an opened commit, or why there are none. The stash list shows its entries' too. */
export function DetailBody({
  state,
  open,
  menu,
}: {
  state: DetailState | undefined;
  open: (file: DiffFile, pinned: boolean) => void;
  menu: (file: DiffFile, at: MenuPoint | HTMLElement) => void;
}) {
  if (!state || state.kind === 'loading')
    return <p className="git-view-note">{tr('git.commitGraphParts.loading')}</p>;
  if (state.kind === 'failed') return <p className="git-view-note git-view-error">{state.error}</p>;
  const { detail } = state;
  return (
    <>
      {detail.files.length > 0 ? (
        <ul className="git-list">
          {detail.files.map((file) => (
            <CommitFile key={file.path} file={file} open={open} menu={menu} />
          ))}
        </ul>
      ) : (
        !detail.truncated && (
          <p className="git-view-note">{tr('git.commitGraphParts.noFilesHaveChanged')}</p>
        )
      )}
      {detail.truncated && (
        <p className="git-view-note">{tr('git.commitGraphParts.tooManyChangedFilesList')}</p>
      )}
    </>
  );
}

export function CommitGraphDetail({
  row,
  columns,
  step,
  state,
  open,
  menu,
}: {
  row: GraphRow;
  columns: number;
  step: number;
  state: DetailState | undefined;
  open: (file: DiffFile, pinned: boolean) => void;
  menu: (file: DiffFile, at: MenuPoint | HTMLElement) => void;
}) {
  return (
    <div className="git-graph-detail" style={{ paddingLeft: columns * step }}>
      <Rail row={row} columns={columns} step={step} />
      <DetailBody state={state} open={open} menu={menu} />
    </div>
  );
}

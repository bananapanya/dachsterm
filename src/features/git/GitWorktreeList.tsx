import { tr } from '../../lib/i18n';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { isMenuKey, type MenuItem, type MenuPoint } from '../../components/ContextMenu';
import { Icon } from '../../components/Icon';
import { useRunningAgents } from '../../lib/agentSessions';
import { call, errorText } from '../../lib/ipc';
import type { Source } from '../../lib/source';
import {
  addWorktreeItem,
  worktreeItems,
  worktreeRows,
  type WorktreeLinks,
  type WorktreeList,
  type WorktreeMenuActions,
  type WorktreeRow,
} from './gitWorktree';
import { moveFocus } from './GitViewList';
import './gitWorktree.css';

type OpenMenu = (at: MenuPoint | HTMLElement, label: string, items: MenuItem[]) => void;

/** The worktrees, asked again whenever `version` changes. A failure is shown, not retried. */
function useWorktrees(source: Source, root: string, version: string) {
  const [list, setList] = useState<WorktreeList | null>(null);
  const [error, setError] = useState('');
  // `source` is a new object on every render of the view; the folder and version decide.
  const from = useRef(source);
  useEffect(() => {
    from.current = source;
  });
  useEffect(() => {
    let live = true;
    void call<WorktreeList>('git_worktree_list', { source: from.current, root })
      .then((value) => {
        if (!live) return;
        setList(value);
        setError('');
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [root, version]);
  return { list, error };
}

/** What a row says besides its name: branch, then what is going on in it. */
function RowState({ row }: { row: WorktreeRow }) {
  const tips: string[] = [];
  if (row.changes) tips.push(tr('git.gitWorktree.changesTip', { count: row.changes }));
  if (row.ahead) tips.push(tr('git.gitWorktree.aheadTip', { count: row.ahead }));
  if (row.behind) tips.push(tr('git.gitWorktree.behindTip', { count: row.behind }));
  const names = row.agents.map((agent) => agent.name).join(', ');
  if (names) tips.push(tr('git.gitWorktree.agentsTip', { names }));
  const flags = [
    row.current && tr('git.gitWorktree.current'),
    row.locked && tr('git.gitWorktree.locked'),
    row.prunable && tr('git.gitWorktree.missing'),
  ].filter(Boolean);
  return (
    <>
      <span className="git-row-folder">{row.branch ?? tr('git.gitWorktree.detached')}</span>
      {flags.length > 0 && <small className="git-worktree-flag">{flags.join(' · ')}</small>}
      <span className="git-worktree-state" title={tips.join('\n') || undefined}>
        {!!row.agents.length && (
          <span className="git-worktree-agents" aria-label={tips.at(-1)}>
            <Icon name="activity" size={12} />
            {row.agents.length}
          </span>
        )}
        {!!row.changes && <span className="git-worktree-changes">●{row.changes}</span>}
        {(!!row.ahead || !!row.behind) && (
          <span className="git-worktree-sync">
            ↑{row.ahead ?? 0} ↓{row.behind ?? 0}
          </span>
        )}
      </span>
    </>
  );
}

function WorktreeRowItem({
  row,
  first,
  menu,
}: {
  row: WorktreeRow;
  first: boolean;
  menu: (at: MenuPoint | HTMLElement) => void;
}) {
  return (
    <li
      className="git-row git-worktree-row"
      data-git-row=""
      data-current={row.current || undefined}
      role="button"
      aria-haspopup="menu"
      tabIndex={first ? 0 : -1}
      title={row.path}
      onClick={(event: MouseEvent) => menu({ x: event.clientX, y: event.clientY })}
      onContextMenu={(event: MouseEvent) => {
        event.preventDefault();
        menu({ x: event.clientX, y: event.clientY });
      }}
      onKeyDown={(event) => {
        if (isMenuKey(event) || event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          menu(event.currentTarget);
        }
      }}
    >
      <Icon name="folder" size={12} />
      <span className="git-row-name">{row.name}</span>
      <RowState row={row} />
    </li>
  );
}

/**
 * The Git view's worktree group (AW.6), only while the repository has more than one. Each row
 * shows its branch, uncommitted changes, how far it is from the viewed branch and the agent
 * sessions working in it while the monitor reads them.
 */
export function GitWorktreeList({
  source,
  root,
  version,
  links,
  actions,
  openMenu,
}: {
  source: Source;
  root: string;
  version: string;
  links: WorktreeLinks | undefined;
  actions: Omit<WorktreeMenuActions, 'links'>;
  openMenu: OpenMenu;
}) {
  const { list, error } = useWorktrees(source, root, version);
  const agents = useRunningAgents();
  const [folded, setFolded] = useState(false);
  if (error) return <p className="git-view-note git-view-error">{error}</p>;
  if (!list || list.worktrees.length < 2) return null;
  const rows = worktreeRows(list, agents, links?.machine ?? null, links?.style ?? 'posix');
  const label = tr('git.gitWorktree.group');
  const headMenu = (at: MenuPoint | HTMLElement) =>
    openMenu(at, tr('git.gitWorktree.groupMenu'), [addWorktreeItem(actions.ask, actions.busy)]);
  return (
    <section className="git-worktrees" aria-label={label} onKeyDown={moveFocus}>
      <div
        className="git-group-bar"
        onContextMenu={(event) => {
          event.preventDefault();
          headMenu({ x: event.clientX, y: event.clientY });
        }}
      >
        <button
          type="button"
          className="git-group-head"
          aria-expanded={!folded}
          onClick={() => setFolded(!folded)}
          onKeyDown={(event) => {
            if (!isMenuKey(event)) return;
            event.preventDefault();
            headMenu(event.currentTarget);
          }}
        >
          <span className="git-row-chevron" data-folded={folded || undefined}>
            <Icon name="chevron" size={12} />
          </span>
          <span>{label}</span>
          <small>{rows.length}</small>
        </button>
      </div>
      {!folded && (
        <ul className="git-list">
          {rows.map((row, index) => (
            <WorktreeRowItem
              key={row.path}
              row={row}
              first={index === 0}
              menu={(at) =>
                openMenu(
                  at,
                  tr('git.gitWorktree.rowMenu', { name: row.name }),
                  worktreeItems(row, { ...actions, links }),
                )
              }
            />
          ))}
        </ul>
      )}
    </section>
  );
}

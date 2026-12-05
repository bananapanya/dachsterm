import { getLocale, tr } from '../../lib/i18n';
import { Fragment, useEffect, useRef, useState, type MouseEvent } from 'react';
import { isMenuKey, type MenuItem, type MenuPoint } from '../../components/ContextMenu';
import { Icon } from '../../components/Icon';
import { call, errorText } from '../../lib/ipc';
import type { Source } from '../../lib/source';
import { DetailBody } from './CommitGraphParts';
import { relativeTime } from './commitCard';
import type { CommitFileOrigin } from './commitGraphModel';
import type { DiffFile } from './gitDiff';
import {
  stashItems,
  stashLabel,
  stashName,
  type StashActions,
  type StashEntry,
  type StashList,
} from './gitManage';
import { moveFocus } from './GitViewList';
import { useCommitDetail } from './useCommitGraph';
import './gitManage.css';

type OpenMenu = (at: MenuPoint | HTMLElement, label: string, items: MenuItem[]) => void;

/** The entries, asked again whenever `version` changes. A failure is shown, not retried. */
function useStashes(source: Source, root: string, version: string) {
  const [list, setList] = useState<StashList | null>(null);
  const [error, setError] = useState('');
  // `source` is a new object on every render of the view; the folder and version decide.
  const from = useRef(source);
  useEffect(() => {
    from.current = source;
  });
  useEffect(() => {
    let live = true;
    void call<StashList>('git_stash_list', { source: from.current, root })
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

function StashRow({
  stash,
  first,
  opened,
  toggle,
  menu,
}: {
  stash: StashEntry;
  first: boolean;
  opened: boolean;
  toggle: () => void;
  menu: (at: MenuPoint | HTMLElement) => void;
}) {
  const { message, branch } = stashLabel(stash.subject);
  const when = new Date(stash.time * 1000).toLocaleString(getLocale());
  return (
    <li
      className="git-row git-stash-row"
      data-git-row=""
      role="button"
      aria-expanded={opened}
      tabIndex={first ? 0 : -1}
      title={`${stashName(stash)} · ${stash.subject} · ${when}`}
      onClick={toggle}
      onContextMenu={(event: MouseEvent) => {
        event.preventDefault();
        menu({ x: event.clientX, y: event.clientY });
      }}
      onKeyDown={(event) => {
        if (isMenuKey(event)) {
          event.preventDefault();
          menu(event.currentTarget);
        } else if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          toggle();
        }
      }}
    >
      <span className="git-row-chevron" data-folded={!opened || undefined}>
        <Icon name="chevron" size={12} />
      </span>
      <span className="git-row-name">{message}</span>
      {branch && <span className="git-row-folder">{branch}</span>}
      <small className="git-stash-time">{relativeTime(stash.time)}</small>
    </li>
  );
}

/** The Git view's stash group (GV.5), only while there is something stashed. */
export function GitStashList({
  source,
  root,
  version,
  actions,
  openMenu,
  openFile,
}: {
  source: Source;
  root: string;
  version: string;
  actions: Omit<StashActions, 'show'>;
  openMenu: OpenMenu;
  openFile: (file: DiffFile, origin: CommitFileOrigin, pinned: boolean) => void;
}) {
  const { list, error } = useStashes(source, root, version);
  const [folded, setFolded] = useState(false);
  const { opened, details, toggle } = useCommitDetail(source, root);
  if (error) return <p className="git-view-note git-view-error">{error}</p>;
  if (!list?.stashes.length) return null;
  const label = tr('git.gitManage.stash');
  const show = (stash: StashEntry) => {
    setFolded(false);
    if (opened !== stash.hash) toggle(stash.hash);
  };
  const detail = opened ? details.get(opened) : undefined;
  const parent = detail?.kind === 'ready' ? (detail.detail.parents[0] ?? null) : null;
  return (
    <section className="git-stash" aria-label={label} onKeyDown={moveFocus}>
      <div className="git-group-bar">
        <button
          type="button"
          className="git-group-head"
          aria-expanded={!folded}
          onClick={() => setFolded(!folded)}
        >
          <span className="git-row-chevron" data-folded={folded || undefined}>
            <Icon name="chevron" size={12} />
          </span>
          <span>{label}</span>
          <small>{list.stashes.length}</small>
        </button>
      </div>
      {!folded && (
        <ul className="git-list">
          {list.stashes.map((stash, index) => (
            <Fragment key={stash.hash}>
              <StashRow
                stash={stash}
                first={index === 0}
                opened={opened === stash.hash}
                toggle={() => toggle(stash.hash)}
                menu={(at) =>
                  openMenu(
                    at,
                    tr('git.gitManage.refMenu', { name: stashName(stash) }),
                    stashItems(stash, { ...actions, show }),
                  )
                }
              />
              {opened === stash.hash && (
                <li className="git-stash-files">
                  <DetailBody
                    state={details.get(stash.hash)}
                    open={(file, pinned) => openFile(file, { hash: stash.hash, parent }, pinned)}
                    menu={(file, at) =>
                      openMenu(at, tr('git.commitGraphList.workspace2', { path: file.path }), [
                        {
                          label: tr('git.commitGraphList.openDiffView'),
                          disabled: !file.readable,
                          run: () => openFile(file, { hash: stash.hash, parent }, true),
                        },
                      ])
                    }
                  />
                </li>
              )}
            </Fragment>
          ))}
        </ul>
      )}
      {list.truncated && <p className="git-view-note">{tr('git.gitManage.moreStashes')}</p>}
    </section>
  );
}

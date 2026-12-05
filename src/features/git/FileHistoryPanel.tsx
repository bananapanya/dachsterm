import { getLocale, tr } from '../../lib/i18n';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  ContextMenu,
  anchorBelow,
  isMenuKey,
  type MenuRequest,
} from '../../components/ContextMenu';
import { Icon } from '../../components/Icon';
import {
  closeFileHistory,
  fileHistoryShown,
  subscribeFileHistory,
  type FileHistoryShown,
} from '../../lib/fileHistoryRequest';
import { call, errorText } from '../../lib/ipc';
import { sameSource } from '../../lib/source';
import type { TerminalSession } from '../terminal/session';
import { sessionSource } from '../terminal/sessionKind';
import { relativeTime } from './commitCard';
import { graphStopped, type CommitFileOrigin } from './commitGraphModel';
import {
  commitFile,
  compareFile,
  historyItems,
  historyRows,
  pickRows,
  type FileLog,
  type HistoryPair,
  type HistoryRow,
} from './fileHistory';
import type { DiffFile } from './gitDiff';
import { moveFocus } from './GitViewList';
import './fileHistory.css';

type Loaded = { id: number; log: FileLog } | { id: number; error: string };

export type FileHistoryOpeners = {
  /** One commit's diff of the file against its first parent. */
  openCommitFile: (file: DiffFile, origin: CommitFileOrigin, root: string, pinned: boolean) => void;
  /** The file in two revisions, `oldPath` being its name in `left`. */
  openCompare: (
    file: Pick<DiffFile, 'path' | 'oldPath'>,
    left: string,
    right: string,
    root: string,
    pinned: boolean,
  ) => void;
};

function useFileLog(request: FileHistoryShown) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    let live = true;
    const { id, source, folder, path } = request;
    call<FileLog>('git_file_log', { source, folder, path }).then(
      (log) => live && setLoaded({ id, log }),
      (e: unknown) => live && setLoaded({ id, error: errorText(e) }),
    );
    return () => {
      live = false;
    };
    // A request is answered once; its id names everything in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.id]);
  return loaded?.id === request.id ? loaded : null;
}

function Row({
  row,
  first,
  picked,
  click,
  menu,
}: {
  row: HistoryRow;
  first: boolean;
  picked: boolean;
  click: (extend: boolean, pinned: boolean) => void;
  menu: (at: MenuRequest['at']) => void;
}) {
  const when = new Date(row.time * 1000).toLocaleString(getLocale());
  const renamed =
    row.oldPath && tr('git.fileHistory.renamed', { oldPath: row.oldPath, path: row.path });
  const subject =
    row.change === null && !row.subject ? tr('git.fileHistory.mergeNoDiff') : row.subject;
  return (
    <li
      className="git-row file-history-row"
      data-git-row=""
      role="button"
      aria-pressed={picked}
      tabIndex={first ? 0 : -1}
      title={[subject, `${row.author} · ${when} · ${row.hash.slice(0, 7)}`, renamed]
        .filter(Boolean)
        .join('\n')}
      onClick={(event) => click(event.ctrlKey || event.metaKey, false)}
      onDoubleClick={() => click(false, true)}
      onContextMenu={(event) => {
        event.preventDefault();
        menu({ x: event.clientX, y: event.clientY });
      }}
      onKeyDown={(event) => {
        if (isMenuKey(event)) {
          event.preventDefault();
          menu(anchorBelow(event.currentTarget));
        } else if (event.key === 'Enter') {
          event.preventDefault();
          click(false, true);
        } else if (event.key === ' ') {
          event.preventDefault();
          click(true, false);
        }
      }}
    >
      <span className="git-row-name">{subject}</span>
      {row.oldPath && (
        <span className="file-history-renamed" aria-label={renamed || undefined}>
          R
        </span>
      )}
      <small className="file-history-meta">
        {row.author} · {relativeTime(row.time)}
      </small>
    </li>
  );
}

/**
 * The commits that changed one file (GV.4), in the sidebar where the Git view is. A click opens the
 * commit's diff of the file; two picked rows compare from the row menu.
 */
export function FileHistoryPanel({
  request,
  openers,
}: {
  request: FileHistoryShown;
  openers: FileHistoryOpeners;
}) {
  const loaded = useFileLog(request);
  const [picked, setPicked] = useState<string[]>([]);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [notice, setNotice] = useState('');
  const log = loaded && 'log' in loaded ? loaded.log : null;
  const shown = log?.kind === 'log' ? log : null;
  const rows = shown ? historyRows(shown.commits, shown.path) : [];
  const name = (shown?.path ?? request.path).split('/').pop();
  const open = (row: HistoryRow, pinned: boolean) => {
    if (!shown || !row.readable) return;
    const { file, origin } = commitFile(row);
    openers.openCommitFile(file, origin, shown.root, pinned);
  };
  const compare = (pair: HistoryPair) =>
    shown &&
    openers.openCompare(compareFile(pair), pair.older.hash, pair.newer.hash, shown.root, true);
  const actions = {
    open: (row: HistoryRow) => open(row, true),
    compare,
    copy: (text: string) =>
      void call('clipboard_write_text', { text }).catch((e) => setNotice(errorText(e))),
  };
  let body: ReactNode;
  if (!loaded) body = <p className="git-view-note">{tr('git.fileHistory.loading')}</p>;
  else if ('error' in loaded) body = <p className="git-view-note git-view-error">{loaded.error}</p>;
  else if (loaded.log.kind === 'stopped')
    body = <p className="git-view-note">{graphStopped[loaded.log.reason]}</p>;
  else if (loaded.log.kind !== 'log')
    body = (
      <p className="git-view-note git-view-error">
        {loaded.log.kind === 'notRepo' ? tr('git.fileHistory.notRepo') : ''} {loaded.log.detail}
      </p>
    );
  else if (!rows.length) body = <p className="git-view-note">{tr('git.fileHistory.empty')}</p>;
  else
    body = (
      <>
        <ul className="git-list" aria-label={tr('git.fileHistory.commits')} onKeyDown={moveFocus}>
          {rows.map((row, index) => (
            <Row
              key={row.hash}
              row={row}
              first={index === 0}
              picked={picked.includes(row.hash)}
              click={(extend, pinned) => {
                setPicked((old) => pickRows(old, row.hash, extend));
                if (!extend) open(row, pinned);
              }}
              menu={(at) => setMenu({ at, items: historyItems(rows, picked, row, actions) })}
            />
          ))}
        </ul>
        {shown?.hasMore && (
          <p className="git-view-note">{tr('git.fileHistory.more', { count: rows.length })}</p>
        )}
      </>
    );
  return (
    <section className="git-view file-history" aria-label={tr('git.fileHistory.title')}>
      <div className="git-view-head">
        <Icon name="clock" size={14} />
        <span className="file-history-name" title={shown?.path ?? request.path}>
          {tr('git.fileHistory.title')} · {name}
        </span>
        <button
          type="button"
          className="git-view-tool"
          aria-label={tr('git.fileHistory.close')}
          title={tr('git.fileHistory.close')}
          onClick={closeFileHistory}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      <p className="git-view-note file-history-help">{tr('git.fileHistory.help')}</p>
      <div className="git-view-body">{body}</div>
      {notice && <p className="git-view-note git-view-error">{notice}</p>}
      {menu && (
        <ContextMenu
          at={menu.at}
          items={menu.items}
          label={tr('git.fileHistory.commits')}
          close={() => setMenu(null)}
        />
      )}
    </section>
  );
}

/**
 * The Git view, or a file's history in its place while one is asked for on the tab's own source.
 * The view stays mounted underneath, so closing the history finds it as it was.
 */
export function FileHistoryHost({
  session,
  openers,
  children,
}: {
  session: TerminalSession | undefined;
  openers: FileHistoryOpeners;
  children: ReactNode;
}) {
  const request = useSyncExternalStore(subscribeFileHistory, fileHistoryShown);
  const source = session && sessionSource(session);
  const shown = request && source && sameSource(request.source, source) ? request : null;
  return (
    <>
      {shown && <FileHistoryPanel key={shown.id} request={shown} openers={openers} />}
      <div className="file-history-host" hidden={!!shown}>
        {children}
      </div>
    </>
  );
}

import type { BatchOutcome as Outcome, ClickKeys, FileListing as Listing } from './fileList';
import { tr } from '../../lib/i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, errorText } from '../../lib/ipc';
import { useFileDrop } from '../../lib/fileDrop';
import { useFileDragOut } from './dragOut';
import { openByDefault, savedEditor, savedEditorArgs } from '../../lib/externalEdit';
import { revealItem } from '../../lib/revealItem';
import { copyPathsItem, fileKeys, isDeleteKey } from './fileMenuItems';
import { isMac } from '../../lib/platform';
import { localShell } from '../../lib/shell';
import type { LocalTarget, TerminalSession } from '../terminal/session';
import { childPath, selectionAfterClick, withoutNested } from './fileList';
import { ContextMenu, type MenuPoint } from '../../components/ContextMenu';
import { FileAction, FileListArea, FileTreeRow, formatBytes, useFileTree } from './fileTree';
import { AddressBar } from './AddressBar';
import { FollowControl, useDirectoryFollow } from './follow';
import { LocalFileDialog, saveEditor, type LocalFileOperation } from './LocalFileDialog';

type Clipboard = { targetId: string; operation: 'copy' | 'move'; paths: string[] };

// The panel remounts per tab, and pasting into another tab's folder must still work.
let sharedClipboard: Clipboard | null = null;
const shareClipboard = (value: Clipboard | null) => {
  sharedClipboard = value;
};

export function LocalFilePanel({
  session,
  target,
}: {
  session: TerminalSession;
  target: LocalTarget;
}) {
  const targetId = target.id;
  const [listing, setListing] = useState<Listing>({ path: '', entries: [] });
  const [showHidden, setShowHidden] = useState(false);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState('name');
  const [selection, setSelection] = useState<string[]>([]);
  const [clipboard, setClipboardState] = useState(sharedClipboard);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [operation, setOperation] = useState<LocalFileOperation | null>(null);
  const anchor = useRef('');
  const requestId = useRef(0);
  const [context, setContext] = useState<MenuPoint | null>(null);
  const load = useCallback(
    async (next: string, select?: string) => {
      const request = ++requestId.current;
      setBusy(true);
      setError('');
      try {
        const data = await call<Listing>('local_files_list', { targetId, path: next });
        if (request !== requestId.current) return;
        setListing(data);
        setSelection(select ? [select] : []);
        session.rememberFileLocation(data.path);
      } catch (e) {
        if (request === requestId.current) setError(errorText(e));
      } finally {
        if (request === requestId.current) setBusy(false);
      }
    },
    [session, targetId],
  );
  const { follow, setFollow } = useDirectoryFollow(session, load);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const start =
        session.fileLocation() ?? (await call<string>('local_files_home', { targetId }));
      // The terminal's own directory wins once it has reported one.
      if (alive && !(session.wantsDirectoryFollow() && session.snapshot().directory))
        await load(start);
    })().catch((e) => {
      if (alive) setError(errorText(e));
    });
    return () => {
      alive = false;
    };
  }, [load, session, targetId]);
  const view = useMemo(() => ({ showHidden, filter, sort }), [showHidden, filter, sort]);
  const listFolder = useCallback(
    (folder: string) => call<Listing>('local_files_list', { targetId, path: folder }),
    [targetId],
  );
  const tree = useFileTree(listing, view, listFolder, { selection, choose, go: load });
  const { rows, toggle, fileMenu, folderMenu } = tree;
  function choose(row: { name: string }, keys: ClickKeys) {
    const names = rows.map((v) => v.name);
    setSelection(selectionAfterClick(names, selection, row.name, anchor.current, keys));
    anchor.current = row.name;
  }
  const selectedPaths = withoutNested(selection).map((name) => childPath(listing.path, name));
  const selected = selection.length === 1 ? rows.find((e) => e.name === selection[0]) : undefined;
  const source = { kind: 'local', targetId } as const;
  const drag = useFileDragOut(source, (n) => childPath(listing.path, n), selection, setError);
  function setClipboard(value: Clipboard | null) {
    shareClipboard(value);
    setClipboardState(value);
  }
  /** `source` null means paths of this computer, such as files dropped from its file manager. */
  async function runBatch(
    kind: 'copy' | 'move' | 'delete',
    paths: string[],
    source: string | null = targetId,
  ) {
    const result = await call<Outcome>('local_files_batch', {
      sourceTargetId: source,
      targetId,
      operation: kind,
      paths,
      directory: kind === 'delete' ? null : listing.path,
    });
    await load(listing.path);
    setError(result.errors.join('\n'));
    return result;
  }
  const panel = useRef<HTMLElement>(null);
  const dropOver = useFileDrop(
    panel,
    (paths) => void runBatch('copy', paths, null).catch((e) => setError(errorText(e))),
    !!listing.path,
  );
  async function download() {
    setContext(null);
    try {
      const result = await call<Outcome | null>('local_files_download', {
        targetId,
        paths: selectedPaths,
      });
      if (result) setError(result.errors.join('\n'));
    } catch (e) {
      setError(errorText(e));
    }
  }
  function remember(kind: 'copy' | 'move') {
    setContext(null);
    if (selection.length) setClipboard({ targetId, operation: kind, paths: selectedPaths });
  }
  async function paste() {
    setContext(null);
    if (!clipboard) return;
    const { operation: kind, paths, targetId: source } = clipboard;
    try {
      const result = await runBatch(kind, paths, source);
      if (kind === 'move') {
        const remaining = paths.filter((p) => !result.completed.includes(p));
        setClipboard(remaining.length ? { ...clipboard, paths: remaining } : null);
      }
    } catch (e) {
      setError(errorText(e));
    }
  }
  function ask(next: LocalFileOperation) {
    setContext(null);
    setError('');
    setOperation(next);
  }
  function fileKey(event: React.KeyboardEvent) {
    if ((event.target as HTMLElement).closest('input,select,textarea')) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && ['c', 'x', 'v', 'a'].includes(key)) {
      event.preventDefault();
      if (key === 'c') remember('copy');
      else if (key === 'x') remember('move');
      else if (key === 'v') void paste();
      else setSelection(rows.map((e) => e.name));
    } else if (isDeleteKey(event) && selection.length) {
      event.preventDefault();
      ask({ kind: 'delete' });
    } else if (event.key === 'F2' && selected) {
      event.preventDefault();
      ask({ kind: 'rename', value: selected.name });
    } else if (event.key === 'F5') {
      event.preventDefault();
      void load(listing.path);
    } else if (event.key === 'Escape') setContext(null);
  }
  async function perform(current: LocalFileOperation) {
    if (current.kind === 'delete')
      return (await runBatch('delete', selectedPaths)).errors.length === 0;
    if (current.kind === 'edit') {
      await call('local_files_edit', {
        targetId,
        path: selectedPaths[0],
        program: current.program,
        args: savedEditorArgs(),
      });
      saveEditor(current.program);
      return true;
    }
    const renaming = current.kind === 'rename';
    await call('local_files_change', {
      targetId,
      operation: current.kind,
      path: renaming ? selectedPaths[0] : childPath(listing.path, current.value),
      value: renaming ? childPath(listing.path, current.value) : null,
    });
    await load(listing.path);
    return true;
  }
  async function submit() {
    if (!operation) return;
    try {
      if (await perform(operation)) setOperation(null);
    } catch (e) {
      setError(errorText(e));
    }
  }
  const editable = !!selected && !selected.directory;
  return (
    <aside
      ref={panel}
      className={`files ${dropOver ? 'drop-over' : ''}`}
      aria-label={tr('sftp.localFilePanel.localFileExplorer')}
      onKeyDown={fileKey}
    >
      <div className="file-header" title={target.name}>
        <span className="status-dot online" />
        <span className="file-header-name">{target.name}</span>
        <span className="protocol">{target.kind === 'wsl' ? 'WSL' : 'LOCAL'}</span>
      </div>
      <AddressBar
        label={tr('sftp.localFilePanel.localPath')}
        source={source}
        place={targetId}
        shell={localShell(target, isMac)}
        path={listing.path}
        go={load}
      />
      <div
        className="file-actions"
        role="group"
        aria-label={tr('sftp.localFilePanel.fileOperation')}
      >
        <FileAction
          label={tr('sftp.localFilePanel.parentFolder')}
          icon="up"
          onClick={() => void load(childPath(listing.path, '..'))}
        />
        <FileAction
          label={tr('sftp.localFilePanel.refreshFiles')}
          icon="refresh"
          onClick={() => void load(listing.path)}
        />
        <span className="file-actions-gap" />
        <FileAction
          label={tr('common.folder')}
          icon="folderPlus"
          onClick={() => ask({ kind: 'mkdir', value: '' })}
        />
        <FileAction
          label={tr('sftp.localFilePanel.newFile')}
          icon="filePlus"
          onClick={() => ask({ kind: 'newfile', value: '' })}
        />
        <span className="file-actions-gap" />
        <FileAction
          label={tr('common.paste')}
          icon="paste"
          disabled={!clipboard}
          onClick={() => void paste()}
        />
      </div>
      <div className="file-filter">
        <input
          aria-label={tr('sftp.localFilePanel.searchByFilename')}
          placeholder={tr('sftp.localFilePanel.findFile')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <select
          aria-label={tr('sftp.localFilePanel.sortFiles')}
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="name">{tr('sftp.localFilePanel.byName')}</option>
          <option value="date">{tr('sftp.localFilePanel.byLastModified')}</option>
          <option value="size">{tr('sftp.localFilePanel.byFileSize')}</option>
        </select>
      </div>
      <div className="file-options">
        <FollowControl session={session} follow={follow} setFollow={setFollow} />
        <label>
          <input
            type="checkbox"
            checked={showHidden}
            onChange={(e) => setShowHidden(e.target.checked)}
          />
          {tr('sftp.localFilePanel.hideFile')}
        </label>
      </div>
      {error && !operation && (
        <div role="alert" className="inline-error">
          {error}
        </div>
      )}
      <FileListArea tree={tree} aria-busy={busy} {...drag}>
        {rows.map((row) => (
          <FileTreeRow
            key={row.name}
            row={row}
            selected={selection.includes(row.name)}
            toggle={() => toggle(row.name)}
            onClick={(event) => choose(row, event)}
            onContextMenu={(event) => {
              event.preventDefault();
              if (!selection.includes(row.name)) setSelection([row.name]);
              setContext({ x: event.clientX, y: event.clientY });
            }}
            enter={() => {
              if (row.directory) void load(childPath(listing.path, row.name));
              else {
                setSelection([row.name]);
                ask({ kind: 'edit', program: savedEditor() });
              }
            }}
          />
        ))}
        {!busy && !rows.length && (
          <p className="muted file-list-empty">
            {filter && listing.entries.length
              ? tr('tree.noResults')
              : tr('sftp.localFilePanel.thisFolderIsEmpty')}
          </p>
        )}
      </FileListArea>
      <div className="file-selection">
        <div className="file-selection-info">
          <strong>
            {selected?.label ??
              (selection.length
                ? tr('sftp.localFilePanel.itemsSelected', { value1: selection.length })
                : tr('sftp.localFilePanel.selectAFile'))}
          </strong>
          {editable && <small>{formatBytes(selected.size)}</small>}
        </div>
      </div>
      {context && (
        <ContextMenu
          label={tr('sftp.localFilePanel.fileOperation')}
          at={context}
          close={() => setContext(null)}
          items={[
            // WSL files live inside Linux, so taking a copy to this computer is a download.
            ...(target.kind === 'wsl'
              ? [
                  {
                    label: tr('sftp.localFilePanel.download'),
                    disabled: !selection.length,
                    run: () => void download(),
                  },
                ]
              : []),
            ...fileMenu(
              editable ? selectedPaths[0] : undefined,
              () => ask({ kind: 'edit', program: savedEditor() }),
              () =>
                void openByDefault(source, undefined, selectedPaths[0]).catch((e) =>
                  setError(errorText(e)),
                ),
            ),
            revealItem(source, selection.length === 1 ? selectedPaths[0] : undefined, setError),
            {
              label: tr('sftp.localFilePanel.rename'),
              shortcut: 'F2',
              disabled: !selected,
              run: () => selected && ask({ kind: 'rename', value: selected.name }),
            },
            {
              label: tr('common.copy'),
              shortcut: fileKeys.copy,
              separated: true,
              run: () => remember('copy'),
            },
            {
              label: tr('common.cut'),
              shortcut: fileKeys.cut,
              run: () => remember('move'),
            },
            {
              label: tr('common.paste'),
              shortcut: fileKeys.paste,
              disabled: !clipboard,
              run: () => void paste(),
            },
            copyPathsItem(selectedPaths, setError),
            // What the app adds for a folder, such as a chat here (AC.1). WSL gets none yet.
            ...folderMenu(selected?.directory ? selectedPaths[0] : undefined),
            {
              label: tr('common.delete'),
              shortcut: fileKeys.delete,
              separated: true,
              danger: true,
              run: () => ask({ kind: 'delete' }),
            },
          ]}
        />
      )}
      {operation && (
        <LocalFileDialog
          operation={operation}
          selection={selection}
          error={error}
          change={setOperation}
          fail={setError}
          close={() => setOperation(null)}
          submit={() => void submit()}
        />
      )}
    </aside>
  );
}

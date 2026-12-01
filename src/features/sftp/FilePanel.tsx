import type { BatchOutcome, FileListing as Listing } from './fileList';
import { ArchiveFields } from './ArchiveFields';
import { richText, tr } from '../../lib/i18n';
import { TransferQueue, type Transfer } from './TransferQueue';
import { EditorPicker } from './EditorPicker';
import { PermissionEditor } from './PermissionEditor';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { call, desktop, errorText, userAtHost } from '../../lib/ipc';
import { useFileDrop } from '../../lib/fileDrop';
import type { ExternalEdit as Edit } from '../../lib/externalEdit';
import { TerminalSession } from '../terminal/session';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { selectionAfterClick, withoutNested, type FileEntry as Entry } from './fileList';
import { ContextMenu, type MenuPoint } from '../../components/ContextMenu';
import { FileAction, FilePathBar, FileTreeRow, useFileTree } from './fileTree';
import { FollowControl, useDirectoryFollow } from './follow';
import { useFileDragOut } from './dragOut';
import { copyPathsItem, fileKeys } from './fileMenuItems';
import { sessionSource } from '../terminal/sessionKind';
import { operationText } from './fileOperation';
type FileClipboard = { sourceId: string; operation: 'copy' | 'move'; paths: string[] };
export function FilePanel({ session }: { session?: TerminalSession }) {
  if (!session)
    return (
      <aside className="files" aria-label={tr('sftp.filePanel.sftpFileExplorer')}>
        <div className="panel-title">
          <h2>
            <Icon name="folder" />
            {tr('sftp.filePanel.remoteFile')}
          </h2>
          <span className="protocol">SFTP</span>
        </div>
        <div className="file-empty">
          <Icon name="folder" size={38} />
          <h3>{tr('sftp.filePanel.showFilesDirectlyOnThe')}</h3>
          <p>
            {tr('sftp.filePanel.foldersAndFilesWillBe')}
            <br />
            {tr('sftp.filePanel.fileTransfer')}
          </p>
          <div className="empty-capabilities">
            <span>{tr('sftp.filePanel.fileTransfer2')}</span>
            <span>{tr('sftp.filePanel.externalEditor')}</span>
            <span>{tr('sftp.filePanel.permissionManagement')}</span>
          </div>
        </div>
      </aside>
    );
  return <ConnectedFiles key={session.connectionId} session={session} />;
}
function ConnectedFiles({ session }: { session: TerminalSession }) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const id = session.connectionId;
  const isFtp = !!session.profile.protocol && session.profile.protocol !== 'ssh';
  const [listing, setListing] = useState<Listing>({ path: '.', entries: [] });
  const [path, setPath] = useState('.');
  const [hidden, setHidden] = useState(false);
  const [selected, setSelected] = useState<Entry | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<FileClipboard | null>(null);
  const [context, setContext] = useState<MenuPoint | null>(null);
  const anchor = useRef('');
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState('name');
  const [archiveFormat, setArchiveFormat] = useState('zip');
  const [archiveEncoding, setArchiveEncoding] = useState('auto');
  const [archiveLimit, setArchiveLimit] = useState(2048);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [conflict, setConflict] = useState('skip');
  const [pendingDrop, setPendingDrop] = useState<string[]>([]);
  const [edits, setEdits] = useState<Edit[]>([]);
  const [trayChoice, setTrayChoice] = useState<boolean | null>(null);
  const [operation, setOperation] = useState('');
  const [value, setValue] = useState('');
  const [uploadMode, setUploadMode] = useState(
    () => localStorage.getItem('dachsterm.uploadMode') ?? 'ask',
  );
  const requestId = useRef(0);
  const panel = useRef<HTMLElement>(null);
  const [fileEncoding, setFileEncoding] = useState('original');
  const [editorArgs, setEditorArgs] = useState(
    () => localStorage.getItem('dachsterm.editorArgs') ?? '[]',
  );
  const [editor, setEditor] = useState(() => localStorage.getItem('dachsterm.editor') ?? 'code');
  const load = useCallback(
    async (next: string) => {
      const request = ++requestId.current;
      setBusy(true);
      setError('');
      try {
        const data = await call<Listing>('sftp_list', { id, path: next });
        if (request !== requestId.current) return;
        setListing(data);
        setPath(data.path);
        setSelected(null);
        setSelection([]);
      } catch (e) {
        if (request === requestId.current) setError(errorText(e));
      } finally {
        if (request === requestId.current) setBusy(false);
      }
    },
    [id, setError],
  );
  useEffect(() => {
    // Synchronize the remote filesystem when the SSH state becomes ready.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (state.status === 'connected') void load('.');
  }, [state.status, load]);
  const { follow, setFollow } = useDirectoryFollow(session, load, isFtp || working);
  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    async function poll() {
      try {
        const [t, e, c] = await Promise.all([
          call<Transfer[]>('transfer_list'),
          call<Edit[]>('edit_list'),
          call<FileClipboard | null>('file_clipboard', { action: 'get', value: null }),
        ]);
        if (alive) {
          setTransfers(t);
          setEdits(e);
          setClipboard(c);
        }
      } catch {
        /* A closed app cannot update its view. */
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  const dropOver = useFileDrop(panel, setPendingDrop, state.status === 'connected');
  const view = useMemo(() => ({ showHidden: hidden, filter, sort }), [hidden, filter, sort]);
  const listFolder = useCallback(
    (folder: string) => call<Listing>('sftp_list', { id, path: folder }),
    [id],
  );
  const { rows: visible, toggle, folderMenu, fileMenu } = useFileTree(listing, view, listFolder);
  const base = listing.path.replace(/\/$/, '');
  const selectedPaths = withoutNested(selection).map((name) => `${base}/${name}`);
  const drag = useFileDragOut(sessionSource(session), (n) => `${base}/${n}`, selection, setError);
  // Past transfers stay out of the way. Unfinished work opens the tray until the user closes it.
  const trayOpen =
    trayChoice ??
    (edits.some((e) => e.profileId === session.profile.id) ||
      transfers.some((t) => t.profileId === session.profile.id && t.status !== 'completed'));
  function choose(entry: Entry, event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
    setSelected(entry);
    setSelection(
      selectionAfterClick(
        visible.map((e) => e.name),
        selection,
        entry.name,
        anchor.current,
        event,
      ),
    );
    anchor.current = entry.name;
  }
  async function copySelection(operation: 'copy' | 'move') {
    if (!selection.length) return;
    try {
      setClipboard(
        await call<FileClipboard>('file_clipboard', {
          action: 'set',
          value: { sourceId: id, operation, paths: selectedPaths },
        }),
      );
      setContext(null);
      setError('');
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function batch(
    operation: string,
    paths: string[],
    sourceId = id,
    directory = listing.path,
  ) {
    setWorking(true);
    setContext(null);
    try {
      const result = await call<BatchOutcome>('file_batch', {
        id,
        sourceId,
        operation,
        paths,
        directory,
      });
      if (operation === 'move' && clipboard) {
        const remaining = clipboard.paths.filter((p) => !result.completed.includes(p));
        setClipboard(
          await call<FileClipboard | null>('file_clipboard', {
            action: remaining.length ? 'set' : 'clear',
            value: remaining.length ? { ...clipboard, paths: remaining } : null,
          }),
        );
      }
      await load(listing.path);
      setError(result.errors.join('\n'));
      return result.errors.length === 0;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setWorking(false);
    }
  }
  function archive(operation: 'compress' | 'extract') {
    setContext(null);
    setOperation(operation);
    setValue(
      `${listing.path}/${operation === 'compress' ? 'archive.zip' : (selected?.name ?? 'archive') + tr('sftp.filePanel.extract')}`,
    );
  }
  async function paste() {
    if (clipboard) await batch(clipboard.operation, clipboard.paths, clipboard.sourceId);
  }
  function fileKey(event: React.KeyboardEvent) {
    if ((event.target as HTMLElement).closest('input,select,textarea') || working) return;
    if (
      (event.ctrlKey || event.metaKey) &&
      ['c', 'x', 'v', 'a'].includes(event.key.toLowerCase())
    ) {
      event.preventDefault();
      const key = event.key.toLowerCase();
      if (key === 'c' || key === 'x') void copySelection(key === 'c' ? 'copy' : 'move');
      else if (key === 'v') void paste();
      else {
        setSelection(visible.map((e) => e.name));
        setSelected(visible[0] ?? null);
      }
    } else if (event.key === 'Delete' && selection.length) {
      event.preventDefault();
      setOperation('delete');
    } else if (event.key === 'F2' && selection.length === 1 && selected) {
      event.preventDefault();
      setValue(selected.name);
      setOperation('rename');
    } else if (event.key === 'F5') {
      event.preventDefault();
      void load(listing.path);
    } else if (event.key === 'Escape') setContext(null);
  }
  const target = selected ? `${base}/${selected.name}` : listing.path;
  async function run(command: string, args: Record<string, unknown>) {
    try {
      await call(command, args);
      setError('');
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }
  async function resolve(edit: Edit, choice: string, newPath?: string) {
    await run('edit_resolve', {
      id: edit.id,
      connectionId: id,
      profileId: session.profile.id,
      choice,
      path: newPath ?? null,
    });
  }
  return (
    <aside
      ref={panel}
      className={`files ${dropOver ? 'drop-over' : ''}`}
      aria-label={tr('sftp.filePanel.fileExplorer', { value1: isFtp ? 'FTP' : 'SFTP' })}
      onKeyDown={fileKey}
      aria-busy={working}
    >
      <div
        className="file-header"
        title={`${session.profile.name} · ${userAtHost(session.profile)}`}
      >
        <span className={`status-dot ${state.status === 'connected' ? 'online' : ''}`} />
        <span className="file-header-name">
          {session.profile.name} · {session.profile.host}
        </span>
        <span className="protocol">{isFtp ? session.profile.protocol.toUpperCase() : 'SFTP'}</span>
      </div>
      <FilePathBar
        label={tr('sftp.filePanel.remotePath')}
        value={path}
        busy={busy}
        change={setPath}
        submit={() => void load(path)}
      />
      <div className="file-actions" role="group" aria-label={tr('sftp.filePanel.fileOperation')}>
        <FileAction
          label={tr('sftp.filePanel.parentFolder')}
          icon="up"
          onClick={() => void load(`${listing.path}/..`)}
        />
        <FileAction
          label={tr('sftp.filePanel.refreshFiles')}
          icon="refresh"
          onClick={() => void load(listing.path)}
        />
        <span className="file-actions-gap" />
        <FileAction
          label={tr('common.folder')}
          icon="folderPlus"
          onClick={() => {
            setOperation('mkdir');
            setValue('');
          }}
        />
        <FileAction
          label={tr('sftp.filePanel.newFile')}
          icon="filePlus"
          disabled={working}
          onClick={() => {
            setOperation('newfile');
            setValue('');
          }}
        />
        <span className="file-actions-gap" />
        <FileAction
          label={tr('sftp.filePanel.uploadFile')}
          icon="upload"
          onClick={() =>
            void run('transfer_batch', {
              id,
              path: listing.path,
              mode: 'files',
              paths: [],
              conflict,
            })
          }
        />
        <FileAction
          label={tr('sftp.filePanel.uploadFolder')}
          icon="uploadFolder"
          onClick={() =>
            void run('transfer_batch', {
              id,
              path: listing.path,
              mode: 'folders',
              paths: [],
              conflict,
            })
          }
        />
        <span className="file-actions-gap" />
        <FileAction
          label={tr('common.paste')}
          icon="paste"
          disabled={!clipboard || working}
          onClick={() => void paste()}
        />
      </div>
      <div className="file-filter">
        <input
          aria-label={tr('sftp.filePanel.searchByFilename')}
          placeholder={tr('sftp.filePanel.findFile')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <select
          aria-label={tr('sftp.filePanel.sortFiles')}
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="name">{tr('sftp.filePanel.byName')}</option>
          <option value="date">{tr('sftp.filePanel.byLastModified')}</option>
          <option value="size">{tr('sftp.filePanel.byFileSize')}</option>
        </select>
      </div>
      <div className="file-options">
        {!isFtp && <FollowControl session={session} follow={follow} setFollow={setFollow} />}
        <label>
          <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
          {tr('sftp.filePanel.hideFile')}
        </label>
      </div>
      {pendingDrop.length > 0 && (
        <div
          className="transfer-policy"
          role="group"
          aria-label={tr('sftp.filePanel.confirmDropTransfer')}
        >
          <strong>
            {richText('sftp.filePanel.filesFolders', {
              value1: pendingDrop.length,
              path: listing.path,
            })}
          </strong>
          <span>{tr('sftp.filePanel.appliesTheConflictPolicyFor')}</span>
          <button
            onClick={async () => {
              if (
                await run('transfer_batch', {
                  id,
                  path: listing.path,
                  mode: 'drop',
                  paths: pendingDrop,
                  conflict,
                })
              )
                setPendingDrop([]);
            }}
          >
            {tr('sftp.filePanel.addToQueue')}
          </button>
          <button onClick={() => setPendingDrop([])}>{tr('common.cancel')}</button>
        </div>
      )}
      {error && (
        <div role="alert" className="inline-error">
          {error}
        </div>
      )}
      <div className="file-list" aria-busy={busy} {...drag}>
        {visible.map((e) => (
          <FileTreeRow
            key={e.name}
            row={e}
            selected={selection.includes(e.name)}
            toggle={() => toggle(e.name)}
            disabled={working}
            onClick={(event) => choose(e, event)}
            onContextMenu={(event) => {
              event.preventDefault();
              if (!selection.includes(e.name)) {
                setSelected(e);
                setSelection([e.name]);
              }
              setContext({ x: event.clientX, y: event.clientY });
            }}
            onDoubleClick={() => {
              if (e.directory || e.symlink) void load(`${listing.path}/${e.name}`);
              else if (!isFtp) {
                setSelected(e);
                setSelection([e.name]);
                setOperation('edit');
              }
            }}
            title={tr('sftp.filePanel.permissions', {
              value1: e.modified
                ? new Date(e.modified * 1000).toLocaleString()
                : tr('sftp.filePanel.noVisual'),
              value2: e.permissions?.toString(8).slice(-3) ?? '—',
            })}
          />
        ))}
        {!busy && !visible.length && (
          <p className="muted file-list-empty">
            {filter && listing.entries.length
              ? tr('tree.noResults')
              : state.status === 'connected'
                ? tr('sftp.filePanel.thisFolderIsEmpty')
                : tr('sftp.filePanel.loadsFilesAfterConnection')}
          </p>
        )}
      </div>
      <div className="file-selection">
        <div className="file-selection-info">
          <strong>
            {selection.length > 1
              ? tr('sftp.filePanel.itemsSelected', { value1: selection.length })
              : selection.length
                ? selected?.name
                : tr('sftp.filePanel.selectAFile')}
          </strong>
          {selection.length === 1 && selected && (
            <small>
              {selected.modified ? new Date(selected.modified * 1000).toLocaleDateString() : ''}{' '}
              {selected.permissions?.toString(8).slice(-3)}
            </small>
          )}
        </div>
      </div>
      <details
        className="transfer-tray"
        open={trayOpen}
        onToggle={(e) => setTrayChoice(e.currentTarget.open)}
      >
        <summary className="tray-heading">
          <span>{tr('sftp.filePanel.transferAndEdit')}</span>
          <small>
            {richText('sftp.filePanel.inProgress', {
              value1: transfers.filter(
                (t) => t.profileId === session.profile.id && t.status === 'running',
              ).length,
            })}
          </small>
        </summary>
        <label className="transfer-policy">
          {tr('sftp.filePanel.duplicateFileFromNewTransfer')}
          <select
            aria-label={tr('sftp.filePanel.transferConflictPolicy')}
            value={conflict}
            onChange={(e) => setConflict(e.target.value)}
          >
            <option value="skip">{tr('sftp.filePanel.skip')}</option>
            <option value="rename">{tr('sftp.filePanel.rename')}</option>
            <option value="overwrite">{tr('sftp.filePanel.overwriteSelectAll')}</option>
          </select>
          <small>{tr('sftp.filePanel.foldersWithTheSameName')}</small>
          {conflict === 'overwrite' && (
            <strong>{tr('sftp.filePanel.replacesFilesWithTheSame')}</strong>
          )}
        </label>
        <div className="encoding-note">
          {richText('sftp.filePanel.filenameTransferContentMaintainsOriginal', {
            value1: isFtp ? session.profile.encoding : 'UTF-8',
            value2: isFtp && (
              <span>
                {richText('sftp.filePanel.passivePasvModeBinary', {
                  value1:
                    session.profile.protocol === 'ftp'
                      ? tr('sftp.filePanel.tlsDisabled')
                      : tr('sftp.filePanel.tlsCertificateVerification'),
                })}
              </span>
            ),
          })}
        </div>
        <TransferQueue
          transfers={transfers.filter((t) => t.profileId === session.profile.id)}
          connectionId={id}
          profileId={session.profile.id}
          run={run}
          discard={(id) => setOperation(`discard:${id}`)}
        />
        {edits
          .filter((e) => e.profileId === session.profile.id)
          .map((edit) => (
            <div className="edit-item" key={edit.id}>
              <strong>{edit.remote.split('/').pop()}</strong>
              <small role={edit.status === 'pending' ? 'status' : undefined}>{edit.message}</small>
              {edit.status === 'pending' && (
                <div className="file-toolbar">
                  <button className="primary" onClick={() => void resolve(edit, 'retry')}>
                    {tr('sftp.filePanel.uploadNow')}
                  </button>
                  <button onClick={() => void resolve(edit, 'pause')}>
                    {tr('sftp.filePanel.cancelPreserveModifiedVersion')}
                  </button>
                </div>
              )}
              {edit.status === 'uploading' && (
                <button onClick={() => void resolve(edit, 'pause')}>
                  {tr('sftp.filePanel.cancelUpload')}
                </button>
              )}
              <details>
                <summary>{tr('sftp.filePanel.modifiedRecover')}</summary>
                <code>{edit.local}</code>
                <label>
                  {tr('sftp.filePanel.actionAfterSave')}
                  <select
                    value={edit.uploadMode}
                    disabled={edit.status === 'uploading' || edit.status === 'committing'}
                    onChange={(e) => void run('edit_mode', { id: edit.id, mode: e.target.value })}
                  >
                    <option value="ask">{tr('sftp.filePanel.uploadConfirmation')}</option>
                    <option value="auto">{tr('sftp.filePanel.autoUpload')}</option>
                    <option value="manual">{tr('sftp.filePanel.manualUpload')}</option>
                  </select>
                </label>
                <div className="file-toolbar">
                  <button onClick={() => void resolve(edit, 'retry')}>
                    {tr('sftp.filePanel.retry')}
                  </button>
                  <button onClick={() => void resolve(edit, 'pause')}>
                    {tr('sftp.filePanel.stopDetection')}
                  </button>
                  <button onClick={() => void run('edit_close', { id: edit.id })}>
                    {tr('sftp.filePanel.synchronizeFileCleanup')}
                  </button>
                </div>
                {edit.status !== 'watching' && (
                  <div className="file-toolbar">
                    <button
                      onClick={() => {
                        setOperation(`overwrite:${edit.id}`);
                      }}
                    >
                      {tr('sftp.filePanel.overwrite')}
                    </button>
                    <button onClick={() => void resolve(edit, 'reload')}>
                      {tr('sftp.filePanel.downloadAgain')}
                    </button>
                    <button
                      onClick={() => {
                        setOperation(`saveAs:${edit.id}`);
                        setValue(`${edit.remote}.copy`);
                      }}
                    >
                      {tr('sftp.filePanel.rename2')}
                    </button>
                  </div>
                )}
              </details>
            </div>
          ))}
        {!transfers.length && !edits.length && (
          <p className="muted">{tr('sftp.filePanel.dragAFileIntoThis')}</p>
        )}
      </details>
      {working && (
        <p role="status" className="encoding-note">
          {tr('sftp.filePanel.fileOperationInProgressCompleted')}
        </p>
      )}
      {context && selection.length > 0 && (
        <ContextMenu
          label={tr('sftp.filePanel.fileOperation')}
          at={context}
          close={() => setContext(null)}
          items={[
            {
              label: tr('sftp.filePanel.download'),
              disabled: working,
              run: () =>
                void (selection.length === 1 && !selected?.directory
                  ? run('transfer_pick', { id, path: target, upload: false })
                  : run('transfer_batch', {
                      id,
                      path: listing.path,
                      mode: 'download',
                      paths: selectedPaths,
                      conflict,
                    })),
            },
            ...fileMenu(
              selection.length === 1 && !selected?.directory ? target : undefined,
              isFtp ? undefined : () => setOperation('edit'),
            ),
            {
              label: tr('sftp.filePanel.rename3'),
              shortcut: 'F2',
              separated: true,
              disabled: selection.length !== 1 || working,
              run: () => {
                setValue(selected?.name ?? '');
                setOperation('rename');
              },
            },
            {
              label: tr('sftp.filePanel.permissions2'),
              disabled: working,
              run: () => {
                setValue(selected?.permissions?.toString(8).slice(-3) ?? '644');
                setOperation('chmod');
              },
            },
            {
              label: tr('common.copy'),
              shortcut: fileKeys.copy,
              separated: true,
              run: () => void copySelection('copy'),
            },
            {
              label: tr('common.cut'),
              shortcut: fileKeys.cut,
              run: () => void copySelection('move'),
            },
            {
              label: tr('common.paste'),
              shortcut: fileKeys.paste,
              disabled: !clipboard,
              run: () => void paste(),
            },
            copyPathsItem(selectedPaths, setError),
            ...folderMenu(selection.length === 1 && selected?.directory ? target : undefined),
            {
              label: tr('sftp.filePanel.compress'),
              separated: true,
              disabled: isFtp,
              run: () => archive('compress'),
            },
            {
              label: tr('sftp.filePanel.decompress'),
              disabled: isFtp || selection.length !== 1 || !!selected?.directory,
              run: () => archive('extract'),
            },
            {
              label: tr('common.delete'),
              shortcut: 'Delete',
              separated: true,
              danger: true,
              run: () => setOperation('delete'),
            },
          ]}
        />
      )}
      {operation && (
        <Dialog
          title={operationText(operation, selection.length).title}
          size={operation === 'edit' ? 'medium' : 'small'}
          close={() => setOperation('')}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void (async () => {
                let ok: boolean;
                if (operation === 'edit') {
                  localStorage.setItem('dachsterm.editor', editor);
                  localStorage.setItem('dachsterm.uploadMode', uploadMode);
                  let args: unknown;
                  try {
                    args = JSON.parse(editorArgs);
                    if (!Array.isArray(args) || !args.every((v) => typeof v === 'string'))
                      throw new Error();
                  } catch {
                    setError(tr('sftp.filePanel.theEditorMustBeA'));
                    return;
                  }
                  localStorage.setItem('dachsterm.editorArgs', editorArgs);
                  ok = await run('edit_start', {
                    id,
                    profileId: session.profile.id,
                    path: target,
                    program: editor,
                    args,
                    encoding: fileEncoding,
                    uploadMode,
                  });
                } else if (operation.startsWith('discard:')) {
                  ok = await run('transfer_discard', {
                    id: operation.split(':')[1],
                    connectionId: id,
                  });
                } else if (operation.includes(':')) {
                  const [choice, editId] = operation.split(':');
                  ok = await run('edit_resolve', {
                    id: editId,
                    connectionId: id,
                    profileId: session.profile.id,
                    choice,
                    path: value,
                  });
                } else if (operation === 'compress' || operation === 'extract') {
                  setWorking(true);
                  ok = await run('archive_run', {
                    id,
                    request: {
                      operation,
                      paths: selectedPaths,
                      target: value,
                      format: archiveFormat,
                      encoding: archiveEncoding,
                      limitMb: archiveLimit,
                    },
                  });
                  setWorking(false);
                  if (ok) await load(listing.path);
                } else if (operation === 'delete') {
                  ok = await batch('delete', selectedPaths);
                } else if (operation === 'chmod' && selection.length > 1) {
                  ok = true;
                  for (const path of selectedPaths) {
                    if (!(await run('sftp_change', { id, operation: 'chmod', path, value }))) {
                      ok = false;
                      break;
                    }
                  }
                  if (ok) await load(listing.path);
                } else {
                  ok = await run('sftp_change', {
                    id,
                    operation:
                      operation === 'delete'
                        ? selected?.directory
                          ? 'rmdir'
                          : 'delete'
                        : operation,
                    path: ['mkdir', 'newfile'].includes(operation)
                      ? `${listing.path}/${value}`
                      : target,
                    value: operation === 'rename' ? `${listing.path}/${value}` : value,
                  });
                  if (ok) await load(listing.path);
                }
                if (ok) setOperation('');
              })();
            }}
          >
            {operation === 'edit' ? (
              <>
                <EditorPicker value={editor} change={setEditor} fail={setError} />
                <label>
                  {tr('sftp.filePanel.actionAfterSave')}
                  <select value={uploadMode} onChange={(e) => setUploadMode(e.target.value)}>
                    <option value="ask">{tr('sftp.filePanel.uploadDefault')}</option>
                    <option value="auto">{tr('sftp.filePanel.autoUploadOnSave')}</option>
                    <option value="manual">{tr('sftp.filePanel.manualUpload')}</option>
                  </select>
                </label>
                <label>
                  {tr('sftp.filePanel.additionalArgumentsJsonArray')}
                  <input
                    value={editorArgs}
                    onChange={(e) => setEditorArgs(e.target.value)}
                    placeholder='["--new-window"]'
                  />
                </label>
                <label>
                  {tr('sftp.filePanel.remoteFileContentEncoding')}
                  <select value={fileEncoding} onChange={(e) => setFileEncoding(e.target.value)}>
                    <option value="original">
                      {tr('sftp.filePanel.preserveOriginalBytesSelectEncoding')}
                    </option>
                    <option value="utf-8">UTF-8</option>
                    <option value="euc-kr">CP949 / EUC-KR</option>
                    <option value="shift_jis">Shift_JIS</option>
                    <option value="gbk">GBK</option>
                    <option value="big5">Big5</option>
                    <option value="windows-1252">Windows-1252</option>
                  </select>
                  <small>{tr('sftp.filePanel.allOptionsOtherThanPreserve')}</small>
                </label>
                <p className="field-help">{tr('sftp.filePanel.whenSavedInTheEditor')}</p>
              </>
            ) : operation === 'compress' || operation === 'extract' ? (
              <ArchiveFields
                operation={operation}
                value={value}
                setValue={setValue}
                archiveFormat={archiveFormat}
                setArchiveFormat={setArchiveFormat}
                archiveEncoding={archiveEncoding}
                setArchiveEncoding={setArchiveEncoding}
                archiveLimit={archiveLimit}
                setArchiveLimit={setArchiveLimit}
              />
            ) : operation.startsWith('discard:') ? (
              <p>{tr('sftp.filePanel.deletesQueueRecordsAndPartial')}</p>
            ) : operation === 'delete' || operation.startsWith('overwrite') ? (
              <p>
                {operation === 'delete'
                  ? tr('sftp.filePanel.deletesItemsAndAllContents', {
                      value1: selection.length,
                      value2: selection.join(', '),
                    })
                  : tr('sftp.filePanel.replacesTheCurrentServersFiles')}
              </p>
            ) : (
              <label>
                {operation === 'chmod'
                  ? tr('sftp.filePanel.permissions000777')
                  : tr('sftp.filePanel.nameOrPath')}
                <input required value={value} onChange={(e) => setValue(e.target.value)} />
              </label>
            )}
            {operation === 'chmod' && <PermissionEditor value={value} change={setValue} />}
            <div className="form-actions">
              <button type="button" onClick={() => setOperation('')}>
                {tr('common.cancel')}
              </button>
              <button
                disabled={working}
                className={operationText(operation, selection.length).danger ? 'danger' : 'primary'}
              >
                {working
                  ? tr('sftp.filePanel.processing')
                  : operationText(operation, selection.length).action}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </aside>
  );
}

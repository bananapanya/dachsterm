import type { FileListing as Listing, ClickKeys } from './fileList';
import { richText, tr } from '../../lib/i18n';
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { call, errorText, userAtHost } from '../../lib/ipc';
import { useFileDrop } from '../../lib/fileDrop';
import type { TerminalSession } from '../terminal/session';
import { Icon } from '../../components/Icon';
import { Dialog, defaultChoice } from '../../components/Dialog';
import { dayOf, selectionAfterClick, type FileEntry as Entry } from './fileList';
import type { MenuPoint } from '../../components/ContextMenu';
import { FileListArea, FileTreeRow, useFileTree, useSelected } from './fileTree';
import { AddressBar } from './AddressBar';
import { FileListTools, FileOptions } from './FileListTools';
import { FollowControl, useDirectoryFollow } from './follow';
import { useFileDragOut } from './dragOut';
import { isDeleteKey } from './fileMenuItems';
import { sessionSource } from '../terminal/sessionKind';
import type { Source } from '../../lib/source';
import { RemoteFileDialog, useRemoteFilePreferences } from './RemoteFileDialog';
import { RemoteFileMenu, type SelectionAction } from './RemoteFileMenu';
import type { RemoteFileOperation } from './remoteFileOperation';
import { RemoteTransferTray, TransferPolicyPicker } from './RemoteTransferTray';
import { useRemoteListing } from './useRemoteListing';
import { editsOf, useFileQueues } from './useFileQueues';
import { useRemoteFileBatch } from './useRemoteFileBatch';
import { RemoteFileToolbar } from './RemoteFileToolbar';
export function FilePanel({
  session,
  showConnections,
}: {
  session?: TerminalSession;
  showConnections?: () => void;
}) {
  const source = session && sessionSource(session);
  if (!session || !source || source.kind === 'local')
    return (
      <aside className="files" aria-label={tr('sftp.filePanel.browseFiles')}>
        <div className="file-empty">
          <Icon name="folder" size={28} />
          <h3>{tr('sftp.filePanel.browseFiles')}</h3>
          <p>{tr('sftp.filePanel.chooseFileSession')}</p>
          {showConnections && (
            <button onClick={showConnections}>{tr('sftp.sidebarFiles.viewConnectionList')}</button>
          )}
        </div>
      </aside>
    );
  return <ConnectedFiles key={session.connectionId} session={session} source={source} />;
}
function ConnectedFiles({ session, source }: { session: TerminalSession; source: Source }) {
  const status = useSyncExternalStore(session.subscribe, () => session.snapshot().status);
  const { connectionId: id, profile } = session;
  const isFtp = session.kind === 'ftp';
  const [hidden, setHidden] = useState(false);
  const [context, setContext] = useState<MenuPoint | null>(null);
  const anchor = useRef('');
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState('name');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState('skip');
  const [pendingDrop, setPendingDrop] = useState<{ directory: string; paths: string[] } | null>(
    null,
  );
  const panel = useRef<HTMLElement>(null);
  const [operation, setOperation] = useState<RemoteFileOperation | null>(null);
  const preferences = useRemoteFilePreferences();
  const { listing, busy, load, refresh, selectedEntries, setSelectedEntries } = useRemoteListing(
    id,
    status === 'connected',
    setError,
  );
  const selection = useMemo(() => selectedEntries.map((entry) => entry.name), [selectedEntries]);
  const selected = selectedEntries.at(-1);
  const { follow, setFollow } = useDirectoryFollow(session, load, isFtp || working);
  const reload = () => void refresh(listing.path, selected?.name);
  const batch = useRemoteFileBatch(id, refresh, setWorking, setError);
  const { transfers, edits } = useFileQueues(id, reload, batch.setClipboard);
  const dropOver = useFileDrop(
    panel,
    (paths) => {
      if (paths.length) {
        setError('');
        setPendingDrop({ directory: listing.path, paths });
      }
    },
    status === 'connected' && !pendingDrop && !operation && !working,
  );
  const view = useMemo(() => ({ showHidden: hidden, filter, sort }), [hidden, filter, sort]);
  const listFolder = useCallback(
    (folder: string) => call<Listing>('sftp_list', { id, path: folder }),
    [id],
  );
  const tree = useFileTree(listing, view, listFolder, { selection, choose, go: load });
  const { rows: visible, toggle } = tree;
  const base = listing.path.replace(/\/$/, '');
  const target = selected ? `${base}/${selected.name}` : listing.path;
  const { selectedNames, selectedPaths } = useSelected(selection, listing.path);
  const drag = useFileDragOut(source, (n) => `${base}/${n}`, selection, setError);
  function choose(entry: Entry, event: ClickKeys) {
    const names = selectionAfterClick(
      visible.map((row) => row.name),
      selection,
      entry.name,
      anchor.current,
      event,
    );
    const byName = new Map([...selectedEntries, ...visible].map((row) => [row.name, row]));
    setSelectedEntries(names.map((name) => byName.get(name)!));
    anchor.current = entry.name;
  }
  function open(operation: RemoteFileOperation) {
    setError('');
    setOperation(operation);
  }
  function openSelection(kind: SelectionAction) {
    if (!selected) return;
    const directory = listing.path;
    switch (kind) {
      case 'rename':
        return open({ kind, directory, path: target, value: selected.name });
      case 'edit':
        return open({ kind, path: target });
      case 'chmod':
        return open({
          kind,
          directory,
          paths: selectedPaths,
          count: selection.length,
          value: selected.permissions?.toString(8).slice(-3) ?? '644',
        });
      case 'delete':
        return open({ kind, directory, paths: selectedPaths, names: selection });
      case 'compress':
      case 'extract': {
        const name =
          kind === 'compress'
            ? `archive.${preferences.archiveFormat}`
            : selected.name + tr('sftp.filePanel.extract');
        return open({ kind, directory, paths: selectedPaths, value: `${base}/${name}` });
      }
    }
  }
  const paste = () => batch.paste(listing.path);
  const copy = (mode: 'copy' | 'move') => batch.copySelection(mode, selectedPaths);
  function fileKey(event: React.KeyboardEvent) {
    if (
      (event.target as HTMLElement).closest('input,select,textarea,dialog,.transfer-tray') ||
      working
    )
      return;
    if (
      (event.ctrlKey || event.metaKey) &&
      ['c', 'x', 'v', 'a'].includes(event.key.toLowerCase())
    ) {
      event.preventDefault();
      const key = event.key.toLowerCase();
      if (key === 'c' || key === 'x') void copy(key === 'c' ? 'copy' : 'move');
      else if (key === 'v') void paste();
      else {
        setSelectedEntries(visible);
      }
    } else if (isDeleteKey(event) && selection.length) {
      event.preventDefault();
      openSelection('delete');
    } else if (event.key === 'F2' && selection.length === 1 && selected) {
      event.preventDefault();
      openSelection('rename');
    } else if (event.key === 'F5') {
      event.preventDefault();
      void load(listing.path);
    } else if (event.key === 'Escape') setContext(null);
  }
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
  const singleFile = selectedEntries.length === 1 && !selected?.directory ? target : undefined;
  function download() {
    return singleFile
      ? run('transfer_pick', { id, path: singleFile, upload: false })
      : run('transfer_batch', {
          id,
          path: listing.path,
          mode: 'download',
          paths: selectedPaths,
          conflict,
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
      <div className="file-header" title={`${profile.name} · ${userAtHost(profile)}`}>
        <span className={`status-dot ${status === 'connected' ? 'online' : ''}`} />
        <span className="file-header-name">
          {profile.name} · {profile.host}
        </span>
        <span className="protocol">{isFtp ? profile.protocol.toUpperCase() : 'SFTP'}</span>
      </div>
      <AddressBar
        label={tr('sftp.filePanel.remotePath')}
        source={source}
        place={profile.id}
        path={listing.path}
        go={load}
      />
      <FileListTools
        filter={filter}
        setFilter={(value) => {
          setFilter(value);
          setSelectedEntries([]);
        }}
        sort={sort}
        setSort={setSort}
        reversible={isFtp}
      >
        <RemoteFileToolbar
          up={() => void load(`${listing.path}/..`)}
          reload={() => void load(listing.path)}
          create={(kind) => open({ kind, directory: listing.path })}
          working={working}
          canPaste={batch.canPaste}
          paste={paste}
          upload={(mode) =>
            void run('transfer_batch', { id, path: listing.path, mode, paths: [], conflict })
          }
        />
      </FileListTools>
      <FileOptions
        hidden={hidden}
        setHidden={(value) => {
          setHidden(value);
          setSelectedEntries([]);
        }}
      >
        {!isFtp && <FollowControl session={session} follow={follow} setFollow={setFollow} />}
      </FileOptions>
      {pendingDrop && (
        <Dialog
          size="small"
          title={tr('sftp.filePanel.confirmDropTransfer')}
          close={() => {
            if (!working) {
              setPendingDrop(null);
              setError('');
            }
          }}
          portal
        >
          <p>
            {richText('sftp.filePanel.filesFolders', {
              value1: pendingDrop.paths.length,
              path: pendingDrop.directory,
            })}
          </p>
          <TransferPolicyPicker conflict={conflict} setConflict={setConflict} />
          {error && <p role="alert">{error}</p>}
          <div className="form-actions">
            <button
              ref={defaultChoice}
              disabled={working}
              onClick={() => {
                setPendingDrop(null);
                setError('');
              }}
            >
              {tr('common.cancel')}
            </button>
            <button
              disabled={working}
              className="primary"
              onClick={async () => {
                setWorking(true);
                try {
                  if (
                    await run('transfer_batch', {
                      id,
                      path: pendingDrop.directory,
                      mode: 'drop',
                      paths: pendingDrop.paths,
                      conflict,
                    })
                  )
                    setPendingDrop(null);
                } finally {
                  setWorking(false);
                }
              }}
            >
              {tr('sftp.filePanel.addToQueue')}
            </button>
          </div>
        </Dialog>
      )}
      {error && !pendingDrop && (
        <div role="alert" className="inline-error">
          {error}
        </div>
      )}
      <FileListArea
        tree={tree}
        sorting={isFtp ? { value: sort, change: setSort } : undefined}
        aria-busy={busy}
        {...drag}
      >
        {visible.map((e) => (
          <FileTreeRow
            key={e.name}
            row={e}
            selected={selectedNames.has(e.name)}
            toggle={() => toggle(e.name)}
            disabled={working}
            onClick={(event) => choose(e, event)}
            onContextMenu={(event) => {
              event.preventDefault();
              if (!selection.includes(e.name)) {
                setSelectedEntries([e]);
              }
              setContext({ x: event.clientX, y: event.clientY });
            }}
            enter={() => {
              if (e.directory || e.symlink) void load(`${listing.path}/${e.name}`);
              else if (!isFtp) {
                setSelectedEntries([e]);
                open({ kind: 'edit', path: `${base}/${e.name}` });
              }
            }}
          />
        ))}
        {!busy && !visible.length && (
          <p className="muted file-list-empty">
            {filter && listing.entries.length
              ? tr('tree.noResults')
              : status === 'connected'
                ? tr('sftp.filePanel.thisFolderIsEmpty')
                : tr('sftp.filePanel.loadsFilesAfterConnection')}
          </p>
        )}
      </FileListArea>
      <div className="file-selection">
        <div className="file-selection-info" data-selected={selection.length > 0}>
          <strong>
            {selection.length > 1
              ? tr('sftp.filePanel.itemsSelected', { value1: selection.length })
              : selection.length
                ? selected?.name
                : tr('sftp.filePanel.visibleCount', { count: visible.length })}
          </strong>
          {selection.length === 1 && selected && (
            <small>
              {dayOf(selected.modified)} {selected.permissions?.toString(8).slice(-3)}
            </small>
          )}
        </div>
      </div>
      <RemoteTransferTray
        id={id}
        profile={profile}
        isFtp={isFtp}
        transfers={transfers.filter((job) => job.profileId === profile.id)}
        edits={editsOf(edits, profile.id)}
        conflict={conflict}
        setConflict={setConflict}
        run={run}
        open={open}
      />
      {working && (
        <p role="status" className="encoding-note">
          {tr('sftp.filePanel.fileOperationInProgressCompleted')}
        </p>
      )}
      {context && selection.length > 0 && (
        <RemoteFileMenu
          at={context}
          close={() => setContext(null)}
          tree={tree}
          selectedPaths={selectedPaths}
          selection={selectedEntries}
          working={working}
          isFtp={isFtp}
          canPaste={batch.canPaste}
          open={openSelection}
          openDefault={() =>
            void run('edit_open_default', {
              id,
              profileId: profile.id,
              path: target,
              uploadMode: preferences.uploadMode,
            })
          }
          download={download}
          copy={copy}
          paste={paste}
          setError={setError}
        />
      )}
      {operation && (
        <RemoteFileDialog
          operation={operation}
          preferences={preferences}
          connectionId={id}
          profileId={profile.id}
          run={run}
          remove={batch.remove}
          refresh={refresh}
          working={working}
          setWorking={setWorking}
          error={error}
          close={() => setOperation((current) => (current === operation ? null : current))}
        />
      )}
    </aside>
  );
}

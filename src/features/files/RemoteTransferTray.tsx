import { useState } from 'react';
import { richText, tr } from '../../lib/i18n';
import type { Profile } from '../../lib/ipc';
import type { ExternalEdit } from '../../lib/externalEdit';
import { TransferQueue, type Transfer } from './TransferQueue';
import type { RemoteFileOperation } from './remoteFileOperation';

type Props = {
  id: string;
  profile: Profile;
  isFtp: boolean;
  transfers: Transfer[];
  edits: ExternalEdit[];
  conflict: string;
  setConflict: (policy: string) => void;
  run: (command: string, args: Record<string, unknown>) => Promise<boolean>;
  open: (operation: RemoteFileOperation) => void;
};

export function RemoteTransferTray({
  id,
  profile,
  isFtp,
  transfers,
  edits,
  conflict,
  setConflict,
  run,
  open,
}: Props) {
  const [trayChoice, setTrayChoice] = useState<boolean | null>(null);
  const running = transfers.filter((transfer) => transfer.status === 'running').length;
  const trayOpen =
    trayChoice ?? (edits.length > 0 || transfers.some((t) => t.status !== 'completed'));
  const resolve = (edit: ExternalEdit, choice: 'retry' | 'pause' | 'reload') =>
    run('edit_resolve', {
      id: edit.id,
      connectionId: id,
      profileId: profile.id,
      choice,
      path: null,
    });

  return (
    <details
      className="transfer-tray"
      open={trayOpen}
      onToggle={(e) => setTrayChoice(e.currentTarget.open)}
    >
      <summary className="tray-heading">
        <span>{tr('sftp.filePanel.transferAndEdit')}</span>
        {running > 0 && <small>{tr('sftp.filePanel.inProgress', { value1: running })}</small>}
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
          value1: isFtp ? profile.encoding : 'UTF-8',
          value2: isFtp && (
            <span>
              {richText('sftp.filePanel.passivePasvModeBinary', {
                value1:
                  profile.protocol === 'ftp'
                    ? tr('sftp.filePanel.tlsDisabled')
                    : tr('sftp.filePanel.tlsCertificateVerification'),
              })}
            </span>
          ),
        })}
      </div>
      <TransferQueue
        transfers={transfers}
        connectionId={id}
        profileId={profile.id}
        run={run}
        discard={(transferId) => open({ kind: 'discard', transferId })}
      />
      {edits.map((edit) => (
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
                    open({ kind: 'overwrite', editId: edit.id });
                  }}
                >
                  {tr('sftp.filePanel.overwrite')}
                </button>
                <button onClick={() => void resolve(edit, 'reload')}>
                  {tr('sftp.filePanel.downloadAgain')}
                </button>
                <button
                  onClick={() => {
                    open({ kind: 'saveAs', editId: edit.id, value: `${edit.remote}.copy` });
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
  );
}

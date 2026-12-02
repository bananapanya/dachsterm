import { tr, getLocale } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { call, desktop, errorText } from '../../lib/ipc';

type RecoveryFile = { id: string; modified: number };
export function MaintenancePanel({ restored }: { restored: () => void }) {
  const [files, setFiles] = useState<RecoveryFile[]>([]);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const refresh = async () => setFiles(await call<RecoveryFile[]>('recovery_list'));
  useEffect(() => {
    if (desktop)
      void call<RecoveryFile[]>('recovery_list')
        .then(setFiles)
        .catch((e) => setError(errorText(e)));
  }, []);
  async function run(kind: 'create' | 'restore' | 'diagnostics') {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (kind === 'create') {
        await call('recovery_create');
        setMessage(tr('settings.maintenancePanel.createdABackupConfiguration'));
        await refresh();
      } else if (kind === 'restore') {
        const count = await call<number>('recovery_restore', { id: selected });
        setMessage(tr('settings.maintenancePanel.sessionsAddedPleaseReEnter', { count }));
        setConfirm(false);
        setSelected('');
        await refresh();
        restored();
      } else if (await call<boolean>('diagnostics_export')) {
        setMessage(tr('settings.maintenancePanel.savedTheDiagnosticFile'));
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="settings-data"
      aria-label={tr('settings.maintenancePanel.restoreAndDiagnose')}
    >
      <p className="muted">{tr('settings.maintenancePanel.createABackupBeforeDeleting')}</p>
      <div className="form-actions">
        <button disabled={busy || !desktop} onClick={() => void run('create')}>
          {tr('settings.maintenancePanel.createBackupConfiguration')}
        </button>
        <button disabled={busy || !desktop} onClick={() => void run('diagnostics')}>
          {tr('settings.maintenancePanel.saveDiagnosticFile')}
        </button>
      </div>
      <label>
        {tr('settings.maintenancePanel.savedBackupConfiguration')}
        <select
          value={selected}
          disabled={busy}
          onChange={(e) => {
            setSelected(e.target.value);
            setConfirm(false);
          }}
        >
          <option value="">{tr('settings.maintenancePanel.selectBackup')}</option>
          {files.map((file) => (
            <option key={file.id} value={file.id}>
              {new Date(file.modified * 1000).toLocaleString(getLocale())} · {file.id.slice(0, 8)}
            </option>
          ))}
        </select>
      </label>
      <div className="form-actions">
        <button disabled={!selected || busy} onClick={() => setConfirm(true)}>
          {tr('settings.maintenancePanel.selectBackup2')}
        </button>
      </div>
      {confirm && (
        <div>
          <p>{tr('settings.maintenancePanel.keepExistingSessionsAndAdd')}</p>
          <div className="form-actions">
            <button disabled={busy} onClick={() => void run('restore')}>
              {tr('settings.maintenancePanel.confirmSessionAddition')}
            </button>
            <button disabled={busy} onClick={() => setConfirm(false)}>
              {tr('common.cancel')}
            </button>
          </div>
        </div>
      )}
      <p className="muted">{tr('settings.maintenancePanel.theDiagnosticFileContainsOnly')}</p>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

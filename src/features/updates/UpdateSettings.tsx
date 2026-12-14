import { richText, tr } from '../../lib/i18n';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SettingGroup, SettingRow } from '../../components/SettingRows';
import { desktop, errorText } from '../../lib/ipc';
import {
  checkUpdates,
  checkedText,
  installUpdate,
  isBusy,
  loadUpdates,
  progressPercent,
  progressText,
  separateError,
  setAutoUpdates,
  useUpdateStatus,
  type UpdatePhase,
} from './updateState';
import './updates.css';

function PhaseView({
  phase,
  install,
}: {
  phase: UpdatePhase;
  install: (phase: Extract<UpdatePhase, { state: 'available' | 'ready' }>) => void;
}) {
  switch (phase.state) {
    case 'idle':
      return null;
    case 'checking':
      return <p role="status">{tr('updates.updateSettings.checkingForNewVersion')}</p>;
    case 'latest':
      return (
        <p role="status">
          {richText('updates.updateSettings.latestVersionLastChecked', {
            value1: checkedText(phase.checked),
          })}
        </p>
      );
    case 'failed':
      return <p role="alert">{phase.message}</p>;
    case 'installing':
      return (
        <p role="status">
          {richText('updates.updateSettings.installationInProgressTheApp', {
            version: phase.version,
          })}
        </p>
      );
    case 'downloading': {
      const percent = progressPercent(phase);
      return (
        <div className="update-progress" role="status">
          <span>
            {richText('updates.updateSettings.downloading', {
              version: phase.version,
              value2: progressText(phase),
            })}
          </span>
          <progress
            aria-label={tr('updates.updateSettings.downloadInProgress')}
            max={100}
            value={percent ?? undefined}
          />
        </div>
      );
    }
    case 'available':
    case 'ready':
      return (
        <div className="update-available">
          <p>
            {richText('updates.updateSettings.newAvailableVersion', {
              value1: <strong>{phase.version}</strong>,
            })}
          </p>
          {phase.state === 'available' && phase.notes && (
            <pre className="update-notes">{phase.notes}</pre>
          )}
          <p className="field-help">{tr('updates.updateSettings.installingWillCloseAllOpen')}</p>
          <div className="form-actions">
            <button className="primary" onClick={() => install(phase)}>
              {tr(
                phase.state === 'ready'
                  ? 'updates.updateSettings.installNow'
                  : 'updates.updateSettings.downloadAndInstall',
              )}
            </button>
          </div>
        </div>
      );
  }
}

/** Settings → 업데이트: the version, the automatic check, and installing what it found. */
export function UpdateSettings({ restartBlocked }: { restartBlocked: () => boolean }) {
  const status = useUpdateStatus();
  const [error, setError] = useState('');
  const guard = useRef<(() => boolean) | null>(null);
  useLayoutEffect(() => {
    guard.current = restartBlocked;
    return () => {
      guard.current = null;
    };
  }, [restartBlocked]);
  const mayRestart = () => {
    if (!guard.current) return false;
    if (!guard.current()) return true;
    setError(tr('updates.updateSettings.unsaved'));
    return false;
  };
  useEffect(() => {
    void loadUpdates().catch((e) => setError(errorText(e)));
  }, []);
  const run = (action: () => Promise<void>) => {
    setError('');
    void action().catch((e) => setError(errorText(e)));
  };
  if (!desktop)
    return <p className="dialog-empty">{tr('updates.updateSettings.checkAndInstallTheNew')}</p>;
  if (!status)
    return error ? (
      <p role="alert">{error}</p>
    ) : (
      <p role="status">{tr('updates.updateSettings.loading')}</p>
    );
  const busy = isBusy(status.phase);
  const blocked = Boolean(status.unavailable);
  return (
    <div className="update-settings">
      <SettingGroup title={tr('updates.updateSettings.version')}>
        <SettingRow label={tr('updates.updateSettings.currentVersion')}>
          <span className="update-version">{status.current}</span>
        </SettingRow>
        <SettingRow label={tr('updates.updateSettings.autoCheckForNewVersion')}>
          <input
            type="checkbox"
            className="switch"
            checked={status.auto}
            disabled={blocked}
            onChange={(e) => run(() => setAutoUpdates(e.target.checked))}
          />
        </SettingRow>
      </SettingGroup>
      <p className="field-help">{tr('updates.updateSettings.enabledWhenTheAppStarts')}</p>
      {status.unavailable && <p className="update-unavailable">{status.unavailable}</p>}
      <PhaseView
        phase={status.phase}
        install={(phase) => run(() => installUpdate(phase, mayRestart))}
      />
      {separateError(status.phase, error) && <p role="alert">{error}</p>}
      <div className="form-actions">
        <button disabled={busy || blocked} onClick={() => run(() => checkUpdates(false))}>
          {tr('updates.updateSettings.checkNow')}
        </button>
      </div>
    </div>
  );
}

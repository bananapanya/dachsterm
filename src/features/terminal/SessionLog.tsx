import { richText, tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { call, errorText } from '../../lib/ipc';
import { Dialog } from '../../components/Dialog';
import type { TerminalSession } from './session';
import { localTargetOf } from './sessionKind';
import { isRecording, refreshLogStatus, useLogStatus } from './logStatus';
import './sessionLog.css';
export const logLabels: Record<string, string> = {
  get off() {
    return tr('terminal.sessionLog.off');
  },
  get recording() {
    return tr('terminal.sessionLog.recording');
  },
  get paused() {
    return tr('terminal.sessionLog.pause');
  },
  get stopping() {
    return tr('terminal.sessionLog.saving');
  },
  get stopped() {
    return tr('terminal.sessionLog.disconnect');
  },
  get error() {
    return tr('terminal.sessionLog.errorRecordingStopped');
  },
};
const labels = logLabels;
/** Session log settings and controls for one connection, opened from its tab menu. */
export function SessionLogDialog({
  session,
  connected,
  close,
}: {
  session: TerminalSession;
  connected: boolean;
  close: () => void;
}) {
  const [auto, setAuto] = useState(false);
  const [directory, setDirectory] = useState('');
  const [timestamps, setTimestamps] = useState(false);
  const [daily, setDaily] = useState(true);
  const [size, setSize] = useState(10);
  const [keep, setKeep] = useState(10);
  const [masks, setMasks] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const id = session.connectionId;
  const local = localTargetOf(session);
  const autoKey = local ? `local:${local.id}` : `ssh:${session.profile.id}`;
  useEffect(() => {
    let live = true;
    void call<{
      directory: string;
      timestamps: boolean;
      maxBytes: number;
      keepFiles: number;
      daily: boolean;
    } | null>('log_auto_get', { key: autoKey })
      .then((saved) => {
        if (!live) return;
        setAuto(!!saved);
        if (saved) {
          setDirectory(saved.directory);
          setTimestamps(saved.timestamps);
          setSize(saved.maxBytes / 1048576);
          setKeep(saved.keepFiles);
          setDaily(saved.daily);
        }
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [autoKey]);
  const status = useLogStatus(id);
  const options = { directory, timestamps, maxBytes: size * 1048576, keepFiles: keep, daily };
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
      await refreshLogStatus(id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const active = isRecording(status);
  const setAutomatic = (on: boolean) =>
    void run(async () => {
      await call('log_auto', { key: autoKey, options: on ? options : null });
      setAuto(on);
      setNotice(
        on
          ? tr('terminal.sessionLog.willAutomaticallyRecordFromThe')
          : tr('terminal.sessionLog.automaticRecordingHasBeenDisabled'),
      );
    });
  return (
    <Dialog
      title={tr('terminal.sessionLog.sessionLog')}
      description={tr('terminal.sessionLog.onlySavesTerminalOutputAs')}
      className="session-log-dialog"
      close={close}
    >
      <div className={`log-state ${status.state}`} role="status">
        <span className="log-dot" aria-hidden="true" />
        <strong>{labels[status.state]}</strong>
        <span>
          {richText('terminal.sessionLog.bytes', { value1: status.bytes.toLocaleString() })}
        </span>
        {status.message && <span>{status.message}</span>}
        {status.path && <code title={status.path}>{status.path}</code>}
      </div>
      <p className="field-help">
        {tr('terminal.sessionLog.programsOutputtingSensitiveInformationCannot')}
      </p>
      <section className="dialog-section">
        <h3>{tr('terminal.sessionLog.saveLocation')}</h3>
        <p>{tr('terminal.sessionLog.createsANewFolderIn')}</p>
        <div className="log-folder">
          <input
            aria-label={tr('terminal.sessionLog.saveFolder')}
            value={directory}
            onChange={(e) => setDirectory(e.target.value)}
            disabled={active || busy}
          />
          <button
            disabled={active || busy}
            onClick={() =>
              void run(async () => {
                const path = await call<string | null>('log_pick');
                if (path) setDirectory(path);
              })
            }
          >
            {tr('terminal.sessionLog.folderSelection')}
          </button>
        </div>
      </section>
      <section className="dialog-section">
        <h3>{tr('terminal.sessionLog.fileSplitting')}</h3>
        <p>{tr('terminal.sessionLog.stripsAnsiCodesAndWrites')}</p>
        <div className="log-grid">
          <label>
            {tr('terminal.sessionLog.fileSizeMib')}
            <input
              type="number"
              min="1"
              max="1024"
              value={size}
              disabled={active}
              onChange={(e) => setSize(Number(e.target.value))}
            />
          </label>
          <label>
            {tr('terminal.sessionLog.logFilePerSession')}
            <input
              type="number"
              min="1"
              max="100"
              value={keep}
              disabled={active}
              onChange={(e) => setKeep(Number(e.target.value))}
            />
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={daily}
              disabled={active}
              onChange={(e) => setDaily(e.target.checked)}
            />
            {tr('terminal.sessionLog.createsANewFileWhen')}
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={timestamps}
              disabled={active}
              onChange={(e) => setTimestamps(e.target.checked)}
            />
            {tr('terminal.sessionLog.timestampPerLineUtcEpoch')}
          </label>
        </div>
      </section>
      <section className="dialog-section">
        <h3>{tr('terminal.sessionLog.maskedString')}</h3>
        <p>{tr('terminal.sessionLog.hideOnlyInThisSession')}</p>
        <textarea
          aria-label={tr('terminal.sessionLog.hideStringInThisSession')}
          value={masks}
          disabled={active}
          onChange={(e) => setMasks(e.target.value)}
          autoComplete="off"
        />
      </section>
      <section className="dialog-section">
        <h3>{tr('terminal.sessionLog.autoLog')}</h3>
        <div className="log-auto">
          <p>
            {richText('terminal.sessionLog.autoLogAppliesOnlyTo', {
              value1: auto ? tr('terminal.sessionLog.on') : tr('terminal.sessionLog.off'),
              value2: local
                ? tr('terminal.sessionLog.localEnvironment')
                : tr('terminal.sessionLog.session'),
            })}
          </p>
          {auto ? (
            <button disabled={busy} onClick={() => setAutomatic(false)}>
              {tr('terminal.sessionLog.disableAutoLog')}
            </button>
          ) : (
            <button disabled={busy || !directory} onClick={() => setAutomatic(true)}>
              {tr('terminal.sessionLog.enableAutoLogWithThis')}
            </button>
          )}
        </div>
      </section>
      {(error || status.error) && <p role="alert">{error || status.error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="form-actions">
        <button
          className="start danger-quiet"
          disabled={!active || busy}
          onClick={() => void run(() => call('log_action', { id, action: 'stop' }))}
        >
          {tr('terminal.sessionLog.endLogging')}
        </button>
        <button
          disabled={!['recording', 'paused'].includes(status.state) || busy}
          onClick={() =>
            void run(() =>
              call('log_action', {
                id,
                action: status.state === 'paused' ? 'resume' : 'pause',
              }),
            )
          }
        >
          {status.state === 'paused'
            ? tr('terminal.sessionLog.resume')
            : tr('terminal.sessionLog.pause')}
        </button>
        <button
          className="primary"
          disabled={!connected || active || busy || !directory}
          onClick={() =>
            void run(() =>
              call('log_start', { id, options, masks: masks.split('\n').filter(Boolean) }),
            )
          }
        >
          {tr('terminal.sessionLog.startLogging')}
        </button>
      </div>
    </Dialog>
  );
}

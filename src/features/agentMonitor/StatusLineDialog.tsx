import { useEffect, useState } from 'react';
import { defaultChoice, Dialog } from '../../components/Dialog';
import { tr, type MessageKey } from '../../lib/i18n';
import { call, errorText } from '../../lib/ipc';
import type { StatusLineRequest, StatusLineStatus } from './statusLineSetup';
import './setupFiles.css';

type Stage =
  | { kind: 'checking' }
  | { kind: 'ready'; status: StatusLineStatus }
  | { kind: 'running'; status: StatusLineStatus }
  | { kind: 'done'; status: StatusLineStatus }
  | { kind: 'failed'; error: string; status: StatusLineStatus | null };

/** Paths and values a setup changes, one row each. */
export function SetupFiles({ rows }: { rows: [MessageKey, string][] }) {
  return (
    <dl className="agent-monitor-setup-files">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{tr(label)}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What setting up changes on the machine, from what the machine holds now. */
function InstallChanges({ status }: { status: StatusLineStatus }) {
  return (
    <>
      <p>{tr('agentMonitor.statusLineInstallIntro')}</p>
      <SetupFiles
        rows={[
          ['agentMonitor.statusLineScript', status.script],
          ['agentMonitor.statusLineSettings', status.settings],
          ['agentMonitor.statusLineNewCommand', status.command],
          [
            'agentMonitor.statusLineKeptCommand',
            status.previous ?? tr('agentMonitor.statusLineNoCommand'),
          ],
          ['agentMonitor.statusLineRecord', status.record],
          ['agentMonitor.statusLineBackup', status.backup],
        ]}
      />
      <p>{tr('agentMonitor.statusLineInstallKeeps')}</p>
      <p>{tr('agentMonitor.statusLineApplies')}</p>
    </>
  );
}

function UninstallChanges({ status }: { status: StatusLineStatus }) {
  const rows: [MessageKey, string][] = status.ours
    ? [
        ['agentMonitor.statusLineSettings', status.settings],
        [
          'agentMonitor.statusLineRestoreCommand',
          status.previous ?? tr('agentMonitor.statusLineRestoreNone'),
        ],
        ['agentMonitor.statusLineBackup', status.backup],
      ]
    : [];
  rows.push(['agentMonitor.statusLineRemoves', `${status.script}\n${status.record}`]);
  return (
    <>
      <p>{tr('agentMonitor.statusLineUninstallIntro')}</p>
      {!status.ours && <p>{tr('agentMonitor.statusLineKeepsOther')}</p>}
      <SetupFiles rows={rows} />
      <p>{tr('agentMonitor.statusLineKeepsData')}</p>
    </>
  );
}

/**
 * Confirms the status line setup (or undoing it) on one machine, showing exactly what changes
 * there, then carries it out and reports the result in place.
 */
export function StatusLineDialog({
  request,
  close,
}: {
  request: StatusLineRequest;
  close: () => void;
}) {
  const { machine, action } = request;
  const [stage, setStage] = useState<Stage>({ kind: 'checking' });
  useEffect(() => {
    let stopped = false;
    call<StatusLineStatus>('agent_monitor_statusline_status', { machine })
      .then((status) => !stopped && setStage({ kind: 'ready', status }))
      .catch(
        (e: unknown) => !stopped && setStage({ kind: 'failed', error: errorText(e), status: null }),
      );
    return () => {
      stopped = true;
    };
  }, [machine]);

  const install = action === 'install';
  const status = stage.kind === 'checking' ? null : stage.status;
  // The state the machine is in may not be the one the menu saw.
  const pointless =
    !!status &&
    (status.state === 'invalid' ||
      (install ? status.state === 'installed' : status.state === 'notInstalled'));
  const run = async (current: StatusLineStatus) => {
    setStage({ kind: 'running', status: current });
    try {
      const next = await call<StatusLineStatus>(
        install ? 'agent_monitor_statusline_install' : 'agent_monitor_statusline_uninstall',
        { machine },
      );
      setStage({ kind: 'done', status: next });
    } catch (e) {
      setStage({ kind: 'failed', error: errorText(e), status: current });
    }
  };

  return (
    <Dialog
      title={tr(
        install ? 'agentMonitor.statusLineInstallTitle' : 'agentMonitor.statusLineUninstallTitle',
      )}
      description={tr('agentMonitor.statusLineMachine', { machine: request.name })}
      close={close}
    >
      {stage.kind === 'checking' && <p role="status">{tr('agentMonitor.statusLineChecking')}</p>}
      {(stage.kind === 'ready' || stage.kind === 'running') && (
        <>
          {stage.status.state === 'invalid' && (
            <p role="alert">{tr('agentMonitor.statusLineInvalid')}</p>
          )}
          {stage.status.state === 'changed' && <p>{tr('agentMonitor.statusLineChangedNote')}</p>}
          {pointless && stage.status.state !== 'invalid' && (
            <p role="status">
              {tr(install ? 'agentMonitor.statusLineAlready' : 'agentMonitor.statusLineNotSet')}
            </p>
          )}
          {!pointless &&
            (install ? (
              <InstallChanges status={stage.status} />
            ) : (
              <UninstallChanges status={stage.status} />
            ))}
        </>
      )}
      {stage.kind === 'done' && (
        <p role="status">
          {tr(install ? 'agentMonitor.statusLineInstalled' : 'agentMonitor.statusLineUninstalled')}
        </p>
      )}
      {stage.kind === 'failed' && <p role="alert">{stage.error}</p>}
      <div className="form-actions">
        <button type="button" ref={defaultChoice} onClick={close}>
          {tr(stage.kind === 'done' ? 'common.close' : 'common.cancel')}
        </button>
        {stage.kind !== 'done' && !pointless && status && (
          <button
            type="button"
            className="primary"
            disabled={stage.kind === 'running'}
            onClick={() => void run(status)}
          >
            {tr(
              install
                ? 'agentMonitor.statusLineInstallAction'
                : 'agentMonitor.statusLineUninstallAction',
            )}
          </button>
        )}
      </div>
    </Dialog>
  );
}

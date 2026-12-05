import { useEffect, useState } from 'react';
import { defaultChoice, Dialog } from '../../components/Dialog';
import { tr } from '../../lib/i18n';
import { call, errorText } from '../../lib/ipc';
import { hookActions, type HookAction, type HookRequest, type HookStatus } from './agentHooks';
import { SetupFiles } from './StatusLineDialog';
import './setupFiles.css';

type Stage =
  | { kind: 'checking' }
  | { kind: 'ready'; status: HookStatus }
  | { kind: 'running'; status: HookStatus }
  | { kind: 'done'; status: HookStatus; action: HookAction }
  | { kind: 'failed'; error: string; status: HookStatus | null };

const stateText: Record<HookStatus['state'], () => string> = {
  installed: () => tr('agentMonitor.hooksInstalledNow'),
  notInstalled: () => tr('agentMonitor.hooksNotInstalledNow'),
  changed: () => tr('agentMonitor.hooksChanged'),
  invalid: () => tr('agentMonitor.statusLineInvalid'),
};

const actionLabel = (action: HookAction, state: HookStatus['state']) =>
  tr(
    action === 'uninstall'
      ? 'agentMonitor.statusLineUninstallAction'
      : state === 'changed'
        ? 'agentMonitor.hooksReinstallAction'
        : 'agentMonitor.statusLineInstallAction',
  );

/**
 * The tab status hooks on one machine (AW.1): what they are, where they go, and setting them up or
 * removing them. It reads the machine first and offers only what applies to what it finds.
 */
export function AgentHookDialog({ request, close }: { request: HookRequest; close: () => void }) {
  const { machine } = request;
  const [stage, setStage] = useState<Stage>({ kind: 'checking' });
  useEffect(() => {
    let stopped = false;
    call<HookStatus>('agent_hooks_status', { machine })
      .then((status) => !stopped && setStage({ kind: 'ready', status }))
      .catch(
        (e: unknown) => !stopped && setStage({ kind: 'failed', error: errorText(e), status: null }),
      );
    return () => {
      stopped = true;
    };
  }, [machine]);

  const run = async (status: HookStatus, action: HookAction) => {
    setStage({ kind: 'running', status });
    try {
      const next = await call<HookStatus>(
        action === 'install' ? 'agent_hooks_install' : 'agent_hooks_uninstall',
        { machine },
      );
      setStage({ kind: 'done', status: next, action });
    } catch (e) {
      setStage({ kind: 'failed', error: errorText(e), status });
    }
  };
  const status = stage.kind === 'checking' ? null : stage.status;
  const shown = stage.kind === 'ready' || stage.kind === 'running' ? stage.status : null;

  return (
    <Dialog
      title={tr('agentMonitor.hooksTitle')}
      description={tr('agentMonitor.statusLineMachine', { machine: request.name })}
      close={close}
    >
      {stage.kind === 'checking' && <p role="status">{tr('agentMonitor.statusLineChecking')}</p>}
      {shown && (
        <>
          <p>{tr('agentMonitor.hooksIntro')}</p>
          <p role={shown.state === 'invalid' ? 'alert' : 'status'}>{stateText[shown.state]()}</p>
          {shown.state !== 'invalid' && (
            <>
              <SetupFiles
                rows={[
                  ['agentMonitor.statusLineSettings', shown.settings],
                  ['agentMonitor.hooksEvents', shown.events.join(', ')],
                  ['agentMonitor.statusLineBackup', shown.backup],
                ]}
              />
              <p>{tr('agentMonitor.hooksKeeps')}</p>
              <p>{tr('agentMonitor.hooksApplies')}</p>
            </>
          )}
        </>
      )}
      {stage.kind === 'done' && (
        <p role="status">
          {tr(
            stage.action === 'install'
              ? 'agentMonitor.statusLineInstalled'
              : 'agentMonitor.statusLineUninstalled',
          )}
        </p>
      )}
      {stage.kind === 'failed' && <p role="alert">{stage.error}</p>}
      <div className="form-actions">
        <button type="button" ref={defaultChoice} onClick={close}>
          {tr(stage.kind === 'done' ? 'common.close' : 'common.cancel')}
        </button>
        {stage.kind !== 'done' &&
          status &&
          hookActions(status.state).map((action) => (
            <button
              key={action}
              type="button"
              className={action === 'install' ? 'primary' : undefined}
              disabled={stage.kind === 'running'}
              onClick={() => void run(status, action)}
            >
              {actionLabel(action, status.state)}
            </button>
          ))}
      </div>
    </Dialog>
  );
}

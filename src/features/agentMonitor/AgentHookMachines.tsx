import { useEffect, useState } from 'react';
import { tr } from '../../lib/i18n';
import { call, desktop } from '../../lib/ipc';
import { AgentHookDialog } from './AgentHookDialog';
import {
  hookMachineName,
  setUpMachines,
  type HookMachine,
  type HookRequest,
  type HookStatus,
} from './agentHooks';
import { askEach } from './statusLineSetup';
import './agentHooks.css';

type Found = { machine: HookMachine; status: HookStatus }[];

/**
 * The machines whose Claude Code settings have the tab status hooks (AW.1), each with a way to
 * remove them. Setting up starts from a tab's or a session's menu, which name the machine; this
 * list asks every machine it can reach: this PC, the running WSL distributions and the servers of
 * connected SSH tabs.
 */
export function AgentHookMachines() {
  const [found, setFound] = useState<Found | null>(null);
  const [request, setRequest] = useState<HookRequest | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!desktop) return;
    let stopped = false;
    void (async () => {
      const machines = await call<HookMachine[]>('agent_hooks_machines').catch(() => []);
      const statuses = await askEach(
        machines.map((m) => m.id),
        (machine) => call<HookStatus>('agent_hooks_status', { machine }),
      );
      if (!stopped) setFound(setUpMachines(machines, statuses));
    })();
    return () => {
      stopped = true;
    };
  }, [round]);

  return (
    <div className="agent-hook-machines">
      <h4>{tr('agentMonitor.hooksMachinesTitle')}</h4>
      <p className="muted">{tr('agentMonitor.hooksMachinesHow')}</p>
      {desktop && !found && <p role="status">{tr('agentMonitor.statusLineChecking')}</p>}
      {found?.length === 0 && <p className="muted">{tr('agentMonitor.hooksMachinesNone')}</p>}
      {!!found?.length && (
        <ul aria-label={tr('agentMonitor.hooksMachinesTitle')}>
          {found.map(({ machine, status }) => (
            <li key={machine.id}>
              <span>
                {hookMachineName(machine)}
                {status.state === 'changed' && (
                  <span className="muted"> · {tr('agentMonitor.hooksOlder')}</span>
                )}
              </span>
              <button
                type="button"
                onClick={() => setRequest({ machine: machine.id, name: hookMachineName(machine) })}
              >
                {tr('agentMonitor.statusLineUninstallAction')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {request && (
        <AgentHookDialog
          request={request}
          close={() => {
            setRequest(null);
            setRound((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

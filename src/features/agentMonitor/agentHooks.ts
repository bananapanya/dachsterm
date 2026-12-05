import { tr } from '../../lib/i18n';
import type { StatusLineState } from './statusLineSetup';

/**
 * What `agent_hooks_status`, `agent_hooks_install` and `agent_hooks_uninstall` return: the
 * `agent-monitor` crate's `setup::hooks::HookStatus`. `changed` means the app's hooks are there but
 * are not this version's.
 */
export type HookStatus = {
  state: StatusLineState;
  /** Paths as the machine writes them. */
  settings: string;
  backup: string;
  /** The events setting up adds a hook to. */
  events: string[];
  /** How many of the app's hooks the file has now. */
  found: number;
};
/** What `agent_hooks_machines` returns. `name` is empty for this PC. */
export type HookMachine = { id: string; name: string };
/** Which machine's setup to show, by its `MachineView` id, with the name to show it by. */
export type HookRequest = { machine: string; name: string };
export type HookAction = 'install' | 'uninstall';

export const hookMachineName = (machine: HookMachine) =>
  machine.id === 'local' ? tr('agentMonitor.thisPc') : machine.name;

/** What the dialog offers for a state. A file it cannot read is never changed. */
export function hookActions(state: StatusLineState): HookAction[] {
  if (state === 'installed') return ['uninstall'];
  if (state === 'changed') return ['install', 'uninstall'];
  if (state === 'notInstalled') return ['install'];
  return [];
}

/** The machines that have the app's hooks, in the order asked; an unanswered one is left out. */
export function setUpMachines(
  machines: readonly HookMachine[],
  statuses: ReadonlyMap<string, HookStatus | null>,
): { machine: HookMachine; status: HookStatus }[] {
  return machines.flatMap((machine) => {
    const status = statuses.get(machine.id);
    return status && (status.state === 'installed' || status.state === 'changed')
      ? [{ machine, status }]
      : [];
  });
}

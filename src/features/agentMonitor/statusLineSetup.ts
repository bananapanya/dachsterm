import type { MenuItem } from '../../components/ContextMenu';
import { tr } from '../../lib/i18n';
import type { MachineView } from './types';

/** What `agent_monitor_statusline_*` return: the `agent-monitor` crate's `setup::Status`. */
export type StatusLineState = 'notInstalled' | 'installed' | 'changed' | 'invalid';
export type StatusLineStatus = {
  state: StatusLineState;
  /** Paths as the machine writes them. */
  settings: string;
  script: string;
  record: string;
  backup: string;
  /** The `statusLine.command` the setup writes. */
  command: string;
  /** `statusLine` runs the setup's script now. */
  ours: boolean;
  /** The command that keeps running after the script saves the JSON, or that undoing puts back. */
  previous: string | null;
};
export type StatusLineAction = 'install' | 'uninstall';
/** The confirmation to show: which machine, by its `MachineView` id, and what to do there. */
export type StatusLineRequest = { machine: string; name: string; action: StatusLineAction };
export type SetupTarget = { machine: MachineView; name: string; status: StatusLineStatus | null };

/** How long a menu waits for a machine's answer before it offers setting up without knowing. */
export const STATUS_WAIT_MS = 1500;

/** The machines the setup can reach: read without a problem, by an id the backend takes. */
export function setupMachines(machines: MachineView[]): MachineView[] {
  return machines.filter(
    (m) => !m.error && (m.id === 'local' || m.id.startsWith('wsl:') || m.id.startsWith('ssh:')),
  );
}

/**
 * Each machine's setup state, `null` where the answer failed or came too late. The menu opens
 * after this, so a slow server costs at most `waitMs`.
 */
export const askStatuses = (
  machines: string[],
  ask: (machine: string) => Promise<StatusLineStatus>,
  waitMs = STATUS_WAIT_MS,
) => askEach(machines, ask, waitMs);

/** Each machine's answer to `ask`, `null` where it failed or came after `waitMs`. */
export async function askEach<T>(
  machines: string[],
  ask: (machine: string) => Promise<T>,
  waitMs = STATUS_WAIT_MS,
): Promise<Map<string, T | null>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), waitMs);
  });
  const answers = await Promise.all(
    machines.map((machine) =>
      Promise.race([ask(machine).catch(() => null), late]).then((s) => [machine, s] as const),
    ),
  );
  clearTimeout(timer);
  return new Map(answers);
}

/**
 * The setup items for some machines. `named` writes each machine's name in its items, for a menu
 * that covers several. An unknown state offers setting up; the confirmation asks again. With
 * `hooks`, each machine's items end with its tab status hooks setup (AW.1), which reads the
 * machine itself.
 */
export function statusLineItems(
  targets: SetupTarget[],
  named: boolean,
  open: (request: StatusLineRequest) => void,
  separatedFirst: boolean,
  hooks?: (request: { machine: string; name: string }) => void,
): MenuItem[] {
  const items: MenuItem[] = [];
  for (const { machine, name, status } of targets) {
    const item = (action: StatusLineAction, key: SetupKey): MenuItem => ({
      label: named ? tr(`${key}On`, { machine: name }) : tr(key),
      run: () => open({ machine: machine.id, name, action }),
    });
    const group: MenuItem[] = [];
    const state = status?.state ?? 'notInstalled';
    if (state === 'installed') group.push(item('uninstall', 'agentMonitor.statusLineUninstall'));
    else if (state === 'changed')
      group.push(
        item('install', 'agentMonitor.statusLineReinstall'),
        item('uninstall', 'agentMonitor.statusLineUninstall'),
      );
    else if (state === 'invalid')
      group.push({
        ...item('install', 'agentMonitor.statusLineInstall'),
        disabled: true,
        hint: tr('agentMonitor.statusLineInvalidHint'),
      });
    else group.push(item('install', 'agentMonitor.statusLineInstall'));
    if (hooks)
      group.push({
        label: named
          ? tr('agentMonitor.hooksSetupOn', { machine: name })
          : tr('agentMonitor.hooksSetup'),
        run: () => hooks({ machine: machine.id, name }),
      });
    group[0] = { ...group[0], separated: items.length > 0 || separatedFirst };
    items.push(...group);
  }
  return items;
}

type SetupKey =
  | 'agentMonitor.statusLineInstall'
  | 'agentMonitor.statusLineReinstall'
  | 'agentMonitor.statusLineUninstall';

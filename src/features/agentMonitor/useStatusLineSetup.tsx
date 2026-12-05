import { useRef, useState } from 'react';
import type { MenuItem, MenuRequest } from '../../components/ContextMenu';
import { call, desktop } from '../../lib/ipc';
import { AgentHookDialog } from './AgentHookDialog';
import type { HookRequest } from './agentHooks';
import { machineName } from './drawTop';
import { StatusLineDialog } from './StatusLineDialog';
import {
  askStatuses,
  setupMachines,
  statusLineItems,
  type StatusLineRequest,
  type StatusLineStatus,
} from './statusLineSetup';
import type { Snapshot } from './types';

/**
 * The status line setup's menu items and its confirmation, with each machine's tab status hooks
 * setup beside them (AW.1). `open` shows a menu of `base` with the
 * setup items of one machine (`machine`) or, with `null`, of every machine shown. The menu waits
 * for the machines' setup state, at most `STATUS_WAIT_MS`.
 */
export function useStatusLineSetup(snapshot: Snapshot | null, show: (menu: MenuRequest) => void) {
  const [request, setRequest] = useState<StatusLineRequest | null>(null);
  const [hooks, setHooks] = useState<HookRequest | null>(null);
  // Only the latest menu opens: a slower answer for an earlier click is dropped.
  const latest = useRef(0);

  const open = async (at: MenuRequest['at'], base: MenuItem[], machine: string | null) => {
    const asked = ++latest.current;
    const machines = desktop
      ? setupMachines(snapshot?.machines ?? []).filter((m) => machine === null || m.id === machine)
      : [];
    const statuses = await askStatuses(
      machines.map((m) => m.id),
      (id) => call<StatusLineStatus>('agent_monitor_statusline_status', { machine: id }),
    );
    if (asked !== latest.current) return;
    const targets = machines.map((m) => ({
      machine: m,
      name: machineName(m),
      status: statuses.get(m.id) ?? null,
    }));
    const items = [
      ...base,
      ...statusLineItems(targets, machine === null, setRequest, base.length > 0, setHooks),
    ];
    if (items.length) show({ at, items });
  };

  const dialog = (
    <>
      {request && <StatusLineDialog request={request} close={() => setRequest(null)} />}
      {hooks && <AgentHookDialog request={hooks} close={() => setHooks(null)} />}
    </>
  );
  return { open, dialog };
}

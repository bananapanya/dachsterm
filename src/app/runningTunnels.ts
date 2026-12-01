import type { TunnelStatus } from '../features/tunnels/serverPorts';

let current: readonly TunnelStatus[] = [];
const listeners = new Set<() => void>();
const shape = (list: readonly TunnelStatus[]) =>
  list.map((t) => `${t.id}\n${t.connectionId}\n${t.status}`).join('\n\n');

/**
 * The tunnels as the main window last read them for the activity list, for the connection tree to
 * count without asking the backend again. Empty outside the desktop app.
 */
export const runningTunnels = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  snapshot: () => current,
  /** Keeps a reading, and tells the readers only when a tunnel started, stopped or changed. */
  set(list: readonly TunnelStatus[]) {
    if (shape(list) === shape(current)) return;
    current = list;
    listeners.forEach((listener) => listener());
  },
};

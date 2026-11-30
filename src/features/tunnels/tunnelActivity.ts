import type { TunnelStatus } from './serverPorts';

export type TunnelEvent = {
  /** `failed`: it never started, as when a reconnect could not open it again. `lost`: it ran. */
  kind: 'failed' | 'lost';
  tunnel: TunnelStatus;
};

/**
 * The activity a new reading of the running tunnels shows. A stop the user asked for is not news.
 * The first reading only sets the starting point.
 */
export function tunnelEvents(
  memory: ReadonlyMap<string, string> | null,
  list: readonly TunnelStatus[],
) {
  const next = new Map(list.map((t) => [t.id, t.status]));
  if (!memory) return { memory: next, events: [] };
  const events: TunnelEvent[] = [];
  for (const tunnel of list) {
    const before = memory.get(tunnel.id);
    if (before === tunnel.status) continue;
    if (tunnel.status === 'error') events.push({ kind: 'failed', tunnel });
    else if (
      before === 'running' &&
      tunnel.status === 'stopped' &&
      tunnel.ended &&
      tunnel.ended !== 'stopped'
    )
      events.push({ kind: 'lost', tunnel });
  }
  return { memory: next, events };
}

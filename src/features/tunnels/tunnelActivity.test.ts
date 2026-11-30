import { describe, expect, it } from 'vitest';
import type { TunnelStatus } from './serverPorts';
import { tunnelEvents } from './tunnelActivity';

const tunnel = (status: string, ended?: TunnelStatus['ended']): TunnelStatus => ({
  id: 'c1:t1',
  connectionId: 'c1',
  name: 'db',
  kind: 'local',
  port: 15432,
  host: '127.0.0.1',
  targetPort: 5432,
  status,
  message: '',
  ...(ended ? { ended } : {}),
});

function run(...readings: TunnelStatus[][]) {
  let memory: ReadonlyMap<string, string> | null = null;
  return readings.map((list) => {
    const next = tunnelEvents(memory, list);
    memory = next.memory;
    return next.events.map((e) => e.kind);
  });
}

describe('tunnel activity', () => {
  it('starts from the first reading without reporting it', () => {
    expect(run([tunnel('error')])).toEqual([[]]);
  });

  it('reports a tunnel that could not start', () => {
    expect(run([tunnel('starting')], [tunnel('error')], [tunnel('error')])).toEqual([
      [],
      ['failed'],
      [],
    ]);
    expect(run([], [tunnel('error')])).toEqual([[], ['failed']]);
  });

  it('reports a running tunnel that ended by itself, not one the user stopped', () => {
    expect(run([tunnel('running')], [tunnel('stopped', 'disconnected')])).toEqual([[], ['lost']]);
    expect(run([tunnel('running')], [tunnel('stopped', 'failed')])).toEqual([[], ['lost']]);
    expect(run([tunnel('running')], [tunnel('stopped', 'stopped')])).toEqual([[], []]);
  });
});

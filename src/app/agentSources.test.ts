import { describe, expect, it } from 'vitest';
import { machineTab, sshSources } from './agentSources';

const tab = (
  kind: 'ssh' | 'local' | 'ftp',
  connectionId: string,
  status: string,
  name = 'srv',
) => ({
  kind,
  connectionId,
  snapshot: () => ({ status }) as never,
  profile: { name },
});

describe('agent monitor sources', () => {
  it('reads each connected SSH connection once', () => {
    expect(
      sshSources([
        tab('ssh', 'c1', 'connected', 'web'),
        tab('ssh', 'c1', 'connected', 'web'),
        tab('ssh', 'c2', 'connecting'),
        tab('ftp', 'c3', 'connected'),
        tab('local', 'c4', 'connected'),
      ]),
    ).toEqual([{ connectionId: 'c1', label: 'web' }]);
  });
});

describe('agent monitor machine tabs', () => {
  it('finds the SSH tab of a server and nothing for this PC', () => {
    const tabs = [tab('local', 'c0', 'connected'), tab('ssh', 'c1', 'connected', 'web')];
    expect(machineTab(tabs, 'ssh:c1')?.profile.name).toBe('web');
    expect(machineTab(tabs, 'local')).toBeUndefined();
    expect(machineTab(tabs, 'ssh:gone')).toBeUndefined();
  });
});

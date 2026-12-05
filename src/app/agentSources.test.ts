import { describe, expect, it } from 'vitest';
import { machineTab, sshSources, tabMachine } from './agentSources';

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

const local = (id: string, kind: 'shell' | 'wsl') => ({
  ...tab('local', id, 'connected', id),
  localTarget: { id, name: id, kind, follow: 'none' as const },
});

describe('agent monitor machine tabs', () => {
  it('finds this PC in a local shell and a distribution in its own local tab', () => {
    const tabs = [
      local('wsl:Ubuntu', 'wsl'),
      local('pwsh', 'shell'),
      tab('ssh', 'c1', 'connected'),
    ];
    expect(machineTab(tabs, 'local')?.connectionId).toBe('pwsh');
    expect(machineTab(tabs, 'wsl:Ubuntu')?.connectionId).toBe('wsl:Ubuntu');
    expect(machineTab(tabs, 'wsl:Debian')).toBeUndefined();
    expect(machineTab([local('wsl:Ubuntu', 'wsl')], 'local')).toBeUndefined();
  });

  it('finds the SSH tab of a server', () => {
    const tabs = [tab('local', 'c0', 'connected'), tab('ssh', 'c1', 'connected', 'web')];
    expect(machineTab(tabs, 'ssh:c1')?.profile.name).toBe('web');
    expect(machineTab(tabs, 'local')).toBeUndefined();
    expect(machineTab(tabs, 'ssh:gone')).toBeUndefined();
  });
});

describe('the machine of a tab', () => {
  it('is the inverse of finding a tab of a machine', () => {
    const tabs = [
      local('wsl:Ubuntu', 'wsl'),
      local('pwsh', 'shell'),
      tab('ssh', 'c1', 'connected'),
    ];
    expect(tabs.map(tabMachine)).toEqual(['wsl:Ubuntu', 'local', 'ssh:c1']);
    for (const t of tabs) expect(machineTab(tabs, tabMachine(t)!)).toBe(t);
    expect(tabMachine(tab('ftp', 'c3', 'connected'))).toBeNull();
  });
});

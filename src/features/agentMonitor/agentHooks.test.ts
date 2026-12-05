import { describe, expect, it } from 'vitest';
import { hookActions, hookMachineName, setUpMachines, type HookStatus } from './agentHooks';

const status = (state: HookStatus['state']): HookStatus => ({
  state,
  settings: '/h/.claude/settings.json',
  backup: '/h/.claude/settings.json.dachsterm-backup',
  events: ['SessionStart', 'Stop'],
  found: state === 'notInstalled' ? 0 : 2,
});

describe('agent status hooks setup', () => {
  it('offers what the state allows, and nothing for a file it cannot read', () => {
    expect(hookActions('notInstalled')).toEqual(['install']);
    expect(hookActions('installed')).toEqual(['uninstall']);
    expect(hookActions('changed')).toEqual(['install', 'uninstall']);
    expect(hookActions('invalid')).toEqual([]);
  });

  it('lists the machines that have the hooks, leaving out those that did not answer', () => {
    const machines = [
      { id: 'local', name: '' },
      { id: 'wsl:Ubuntu', name: 'Ubuntu' },
      { id: 'ssh:c1', name: 'web' },
      { id: 'ssh:c2', name: 'db' },
      { id: 'ssh:c3', name: 'slow' },
    ];
    const statuses = new Map<string, HookStatus | null>([
      ['local', status('installed')],
      ['wsl:Ubuntu', status('notInstalled')],
      ['ssh:c1', status('changed')],
      ['ssh:c2', status('invalid')],
      ['ssh:c3', null],
    ]);
    expect(setUpMachines(machines, statuses).map(({ machine }) => machine.id)).toEqual([
      'local',
      'ssh:c1',
    ]);
    expect(machines.slice(0, 2).map(hookMachineName)).toEqual(['이 PC', 'Ubuntu']);
  });
});

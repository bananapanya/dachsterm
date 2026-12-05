import { describe, expect, it, vi } from 'vitest';
import { tr } from '../../lib/i18n';
import {
  askStatuses,
  setupMachines,
  statusLineItems,
  type StatusLineRequest,
  type StatusLineState,
  type StatusLineStatus,
} from './statusLineSetup';
import type { MachineView } from './types';

const machine = (id: string, kind: MachineView['kind'], error: string | null = null) => ({
  id,
  label: id,
  kind,
  error,
  unreadable: 0,
});
const local = machine('local', 'local');
const server = machine('ssh:c1', 'ssh');

const status = (state: StatusLineState): StatusLineStatus => ({
  state,
  settings: '/h/.claude/settings.json',
  script: '/h/.claude/agent-monitor-statusline.sh',
  record: '/h/.claude/agent-monitor-statusline.previous.json',
  backup: '/h/.claude/settings.json.dachsterm-backup',
  command: "/bin/sh '/h/.claude/agent-monitor-statusline.sh'",
  ours: state === 'installed',
  previous: null,
});

describe('status line setup menu', () => {
  it('offers only machines read without a problem', () => {
    const machines = [
      local,
      machine('wsl:Ubuntu', 'wsl'),
      server,
      machine('ssh:gone', 'ssh', 'not connected'),
      // The entry that says WSL could not be listed is not a machine.
      machine('wsl', 'wsl', 'failed'),
    ];
    expect(setupMachines(machines).map((m) => m.id)).toEqual(['local', 'wsl:Ubuntu', 'ssh:c1']);
  });

  it('offers what the state allows', () => {
    const opened: StatusLineRequest[] = [];
    const items = (state: StatusLineState | null) =>
      statusLineItems(
        [{ machine: local, name: 'PC', status: state && status(state) }],
        false,
        (request) => opened.push(request),
        true,
      );
    expect(items(null).map((i) => i.label)).toEqual([tr('agentMonitor.statusLineInstall')]);
    expect(items('notInstalled').map((i) => i.label)).toEqual([
      tr('agentMonitor.statusLineInstall'),
    ]);
    expect(items('installed').map((i) => i.label)).toEqual([
      tr('agentMonitor.statusLineUninstall'),
    ]);
    expect(items('changed').map((i) => i.label)).toEqual([
      tr('agentMonitor.statusLineReinstall'),
      tr('agentMonitor.statusLineUninstall'),
    ]);
    const invalid = items('invalid')[0];
    expect(invalid.disabled).toBe(true);
    expect(invalid.hint).toBe(tr('agentMonitor.statusLineInvalidHint'));
    expect(items('installed')[0].separated).toBe(true);

    items('changed')[1].run();
    expect(opened).toEqual([{ machine: 'local', name: 'PC', action: 'uninstall' }]);
  });

  it('names each machine in a menu that covers several', () => {
    const items = statusLineItems(
      [
        { machine: local, name: 'PC', status: status('notInstalled') },
        { machine: server, name: 'web', status: status('installed') },
      ],
      true,
      () => {},
      false,
    );
    expect(items.map((i) => i.label)).toEqual([
      tr('agentMonitor.statusLineInstallOn', { machine: 'PC' }),
      tr('agentMonitor.statusLineUninstallOn', { machine: 'web' }),
    ]);
    expect(items.map((i) => !!i.separated)).toEqual([false, true]);
  });

  it("puts each machine's status hooks setup beside its status line items (AW.1)", () => {
    const asked: { machine: string; name: string }[] = [];
    const items = statusLineItems(
      [
        { machine: local, name: 'PC', status: status('changed') },
        { machine: server, name: 'web', status: null },
      ],
      true,
      () => {},
      false,
      (request) => asked.push(request),
    );
    expect(items.map((i) => i.label)).toEqual([
      tr('agentMonitor.statusLineReinstallOn', { machine: 'PC' }),
      tr('agentMonitor.statusLineUninstallOn', { machine: 'PC' }),
      tr('agentMonitor.hooksSetupOn', { machine: 'PC' }),
      tr('agentMonitor.statusLineInstallOn', { machine: 'web' }),
      tr('agentMonitor.hooksSetupOn', { machine: 'web' }),
    ]);
    items[4].run();
    expect(asked).toEqual([{ machine: 'ssh:c1', name: 'web' }]);
    const one = statusLineItems(
      [{ machine: local, name: 'PC', status: null }],
      false,
      () => {},
      true,
      () => {},
    );
    expect(one.map((i) => i.label)).toEqual([
      tr('agentMonitor.statusLineInstall'),
      tr('agentMonitor.hooksSetup'),
    ]);
  });

  it('gives up on a machine that answers late or fails', async () => {
    vi.useFakeTimers();
    try {
      const asked = askStatuses(
        ['local', 'ssh:slow', 'ssh:broken'],
        (id) =>
          id === 'local'
            ? Promise.resolve(status('installed'))
            : id === 'ssh:slow'
              ? new Promise(() => {})
              : Promise.reject(new Error('no')),
        100,
      );
      await vi.advanceTimersByTimeAsync(100);
      const answers = await asked;
      expect(answers.get('local')?.state).toBe('installed');
      expect(answers.get('ssh:slow')).toBeNull();
      expect(answers.get('ssh:broken')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

import type { SshSource } from '../features/agentMonitor/useAgentPoll';
import type { TerminalSession } from '../features/terminal/session';
import { localTargetOf } from '../features/terminal/sessionKind';
import type { LocalTarget } from '../features/terminal/sessionTypes';

type SshTab = Pick<TerminalSession, 'kind' | 'connectionId' | 'snapshot'> & {
  profile: Pick<TerminalSession['profile'], 'name'>;
};

/** The connected SSH tabs, one per connection: the servers whose sessions the agent monitor reads. */
export function sshSources(sessions: readonly SshTab[]): SshSource[] {
  const seen = new Set<string>();
  const out: SshSource[] = [];
  for (const session of sessions) {
    if (session.kind !== 'ssh' || session.snapshot().status !== 'connected') continue;
    if (seen.has(session.connectionId)) continue;
    seen.add(session.connectionId);
    out.push({ connectionId: session.connectionId, label: session.profile.name });
  }
  return out;
}

type MachineTab = Pick<SshTab, 'kind' | 'connectionId'> & {
  localTarget?: LocalTarget;
};

/**
 * A tab with a shell on a machine the monitor reads: the SSH tab of `ssh:<connectionId>`, a local
 * tab of the distribution for `wsl:<name>` (the same id as the local target), and a local shell
 * that is not WSL for `local`.
 */
export function machineTab<T extends MachineTab>(
  sessions: readonly T[],
  machine: string,
): T | undefined {
  if (machine.startsWith('ssh:')) {
    const id = machine.slice('ssh:'.length);
    return sessions.find((session) => session.kind === 'ssh' && session.connectionId === id);
  }
  return sessions.find((session) => {
    const target = localTargetOf(session);
    if (!target) return false;
    return machine === 'local' ? target.kind === 'shell' : target.id === machine;
  });
}

/**
 * The machine a tab's shell runs on, by the monitor's id, or null for a tab on none it reaches:
 * `ssh:<connectionId>`, `wsl:<name>` or `local`. The inverse of `machineTab`.
 */
export function tabMachine(session: MachineTab): string | null {
  if (session.kind === 'ssh') return `ssh:${session.connectionId}`;
  const target = localTargetOf(session);
  if (!target) return null;
  return target.kind === 'wsl' ? target.id : 'local';
}

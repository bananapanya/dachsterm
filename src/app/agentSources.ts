import type { SshSource } from '../features/agentMonitor/useAgentPoll';
import type { TerminalSession } from '../features/terminal/session';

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

/** The SSH tab of a machine the monitor reads, `ssh:<connectionId>`. */
export function machineTab<T extends Pick<SshTab, 'kind' | 'connectionId'>>(
  sessions: readonly T[],
  machine: string,
): T | undefined {
  if (!machine.startsWith('ssh:')) return undefined;
  const id = machine.slice('ssh:'.length);
  return sessions.find((session) => session.kind === 'ssh' && session.connectionId === id);
}

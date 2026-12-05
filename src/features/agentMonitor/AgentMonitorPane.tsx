import { useState } from 'react';
import { useAgentChannel } from '../../lib/agentChannel';
import { useShareRunningAgents } from '../../lib/agentSessions';
import { tr } from '../../lib/i18n';
import { desktop } from '../../lib/ipc';
import { AgentMonitorScreen } from './AgentMonitorScreen';
import type { Snapshot } from './types';
import type { SessionLinks } from './sessionMenu';
import { useAgentPoll, type SshSource } from './useAgentPoll';
import { publishUsage } from './usageFeed';

/**
 * Claude Code and Codex sessions on this PC, its WSL distributions and the servers of open SSH tabs (AM).
 * Nothing is read while the tab is hidden.
 */
export default function AgentMonitorPane({
  sources,
  visible,
  links,
}: {
  sources: () => SshSource[];
  visible: boolean;
  links: SessionLinks;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const error = useAgentPoll(sources, visible, (next) => {
    setSnapshot(next);
    publishUsage({ usage: next.usage, codexUsage: next.codexUsage, at: next.at });
  });
  useShareRunningAgents(visible ? snapshot?.sessions : null);
  const channel = useAgentChannel();
  const note = !desktop
    ? tr('agentMonitor.desktopOnly')
    : error
      ? tr('agentMonitor.pollFailed', { error })
      : null;
  return (
    <AgentMonitorScreen
      snapshot={snapshot}
      visible={visible}
      note={note}
      links={links}
      channel={channel}
    />
  );
}

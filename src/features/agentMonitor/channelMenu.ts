import type { MenuItem } from '../../components/ContextMenu';
import type { ChannelView } from '../../lib/agentChannel';
import { tr } from '../../lib/i18n';

/**
 * The agent channel's items (AW.10) for a right-click in the monitor: taking a session out of the
 * channel, an act on the app's channel and not on the agent, and resuming a stopped channel. A
 * click on no session (`session` null) offers only the resume.
 */
export function channelItems(
  session: string | null,
  { state, leave, resume }: ChannelView,
): MenuItem[] {
  const items: MenuItem[] = [];
  const member = session ? state.members.find((m) => m.session === session) : undefined;
  if (member)
    items.push({
      label: tr('agentMonitor.channelLeave'),
      separated: true,
      run: () => void leave(member.member),
    });
  if (state.paused)
    items.push({
      label: tr('agentMonitor.channelResume'),
      separated: !member,
      run: () => void resume(),
    });
  return items;
}

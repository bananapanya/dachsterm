import type { TerminalSession } from '../features/terminal/session';
import { joinChannel, type ChannelPlace, type ChannelProgram } from '../lib/agentChannel';
import { channelLine, type LineShell } from '../lib/agentLine';
import { tr } from '../lib/i18n';
import { errorText, type TerminalLaunch } from '../lib/ipc';

/** The agent a start line runs, when it is one the agent channel takes. */
export function channelProgramOf(command: string): ChannelProgram | null {
  const program = /^\S+/.exec(command)?.[0];
  return program === 'claude' || program === 'codex' ? program : null;
}

/** How other agents see the tab: its connection or shell, and the folder's last part. */
export function memberName(tabName: string, folder: string) {
  const last = folder
    .split(/[\\/]+/)
    .filter(Boolean)
    .pop();
  return last ? `${tabName} · ${last}` : tabName;
}

/**
 * Joins the tab's agent to the agent channel (AW.10) and returns its start line with the channel's
 * options. A tab that cannot join starts the agent without them and says why in the tab.
 */
export async function channelLaunch(
  session: TerminalSession,
  launch: TerminalLaunch,
  where: LineShell,
  place: ChannelPlace,
  joined?: (member: string) => void,
): Promise<TerminalLaunch> {
  const program = channelProgramOf(launch.command);
  if (!program) return launch;
  const folder = place.kind === 'ssh' ? place.folder : (place.folder ?? '');
  try {
    const join = await joinChannel({
      tab: session.tabId,
      name: memberName(session.profile.name, folder),
      program,
      place,
    });
    joined?.(join.member);
    return { ...launch, command: channelLine(launch.command, where, join) };
  } catch (e) {
    session.notice(tr('app.agentChannel.notJoined', { reason: errorText(e) }));
    return launch;
  }
}

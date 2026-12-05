import {
  agentLine,
  startsClaude,
  statusHookOptions,
  type LaunchHooks,
  type LineShell,
} from '../lib/agentLine';
import { call, type TerminalLaunch } from '../lib/ipc';

let asked: Promise<LaunchHooks | null> | null = null;

/**
 * The status hooks for the agents the app starts, asked once. Null outside the app or when the
 * backend could not give them, which is asked again next time.
 */
export function launchHooks(): Promise<LaunchHooks | null> {
  asked ??= call<LaunchHooks>('agent_hooks_launch').catch(() => {
    asked = null;
    return null;
  });
  return asked;
}

/**
 * A tab's start command with the status hooks (AW.1) when it starts Claude Code, so the tab shows
 * what the agent does without any change to the machine's settings. Every start the app types goes
 * through here: the agent start, folder favorites, continuing a session and a chat moved to a
 * terminal.
 */
export async function hookedLaunch(
  launch: TerminalLaunch,
  where: LineShell,
  hooks: () => Promise<LaunchHooks | null> = launchHooks,
): Promise<TerminalLaunch> {
  if (!startsClaude(launch.command)) return launch;
  const options = statusHookOptions(launch.command, where, await hooks());
  return options.length
    ? { ...launch, command: agentLine(launch.command, where, options) }
    : launch;
}

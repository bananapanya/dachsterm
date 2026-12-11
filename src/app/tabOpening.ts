import { connectWithLaunch, type LaunchResult, type TabStart } from '../features/terminal/launch';
import { TerminalSession, type LocalTarget } from '../features/terminal/session';
import { localTargetOf } from '../features/terminal/sessionKind';
import { localTransport, type ChannelSeat } from '../features/terminal/transport';
import type { Profile } from '../lib/ipc';
import { isMac } from '../lib/platform';
import { localShell } from '../lib/shell';
import { currentTranslation, tr } from '../lib/i18n';
import type { ThemeDefinition } from '../themes/contract';
import { channelLaunch } from './agentChannelLaunch';
import { hookedLaunch } from './agentHookLaunch';
import { noteAgentStart } from './agentRestore';
import { noteAgentFolder } from './agentTabFolder';
import { localClusterOf, localTabProfile, type LocalClusterProfile } from './connectionSections';
import type { Beside } from './useWorkspaceLayout';
import { tabKey, type TabRef } from './workspaceLayout';

export const sessionRef = (session: TerminalSession): TabRef => ({
  kind: 'session',
  tabId: session.tabId,
});
export const sessionKey = (session: TerminalSession) => tabKey(sessionRef(session));

/**
 * How a new terminal tab opens: beside a group, with a start command that runs once, or in a
 * folder. A shell of this PC is started in the folder. An SSH shell gets one `cd` typed at its
 * first prompt, and a connection that uses a tmux session ignores the folder.
 */
export type Opening = TabStart & {
  beside?: Beside;
  /** Called once the tab exists, before it connects. */
  opened?: (session: TerminalSession) => void;
  /** Called once the start line was typed, or could not be, or the tab has none to type. */
  launched?: (result: LaunchResult) => void;
  /**
   * Opened by a saved workspace (IX.9): a shell of this PC whose folder is gone starts in the home
   * folder instead of leaving no tab, and a folder line that could not be typed is told in the tab.
   */
  restored?: true;
  /** Its agent joins the agent channel (AW.10). */
  channel?: true;
};
export type LocalOpening = Opening & { cluster?: LocalClusterProfile };

/** What a terminal tab opens on: one of this PC's shells, or a saved connection. */
export type TabPlace =
  | { kind: 'local'; target: LocalTarget; cluster?: LocalClusterProfile }
  | { kind: 'saved'; profile: Profile };

/** What a tab was opened on, to open the same again. `saved` is its connection as saved now. */
export function placeOf(session: TerminalSession, saved: Profile): TabPlace {
  const target = localTargetOf(session);
  return target
    ? { kind: 'local', target, cluster: localClusterOf(session.profile) }
    : { kind: 'saved', profile: saved };
}

/** The folder a tab's shell is in now, to open the same target there again; none when unknown. */
export const folderOf = (session: TerminalSession) => session.snapshot().directory || undefined;

/** The channel seat of a local tab that joins, shared by its making and its start. */
const seats = new WeakMap<LocalOpening, ChannelSeat>();
function seatOf(at: LocalOpening) {
  if (!at.channel) return undefined;
  const seat: ChannelSeat = { member: null };
  seats.set(at, seat);
  return seat;
}

/** A tab on one of this PC's shells, not started yet. */
export const localSession = (target: LocalTarget, at: LocalOpening, theme: ThemeDefinition) =>
  new TerminalSession(
    localTabProfile(target, at.cluster),
    theme,
    () => {},
    localTransport(target, at.folder, seatOf(at)),
  );

/**
 * Starts a local tab. One that was to start in a folder leaves no tab behind when it cannot,
 * for example because the folder is gone: `failed` gets the reason and closes the tab. A restored
 * tab starts again in the home folder and says why in the tab. A launch command is typed at the
 * first prompt, with the status hooks when it starts Claude Code; the shell already starts in the
 * folder, so the launch carries none.
 */
export async function startLocal(
  session: TerminalSession,
  at: LocalOpening,
  failed: (message: string) => void,
) {
  at.opened?.(session);
  noteAgentFolder(session, at);
  const target = localTargetOf(session);
  const where = { shell: target ? localShell(target, isMac) : 'posix', remote: false } as const;
  const hooked =
    at.launch && (await hookedLaunch({ folder: '', command: at.launch.command }, where));
  // The agent joins before the shell starts, so the shell starts with the member's token.
  const seat = seats.get(at);
  const place =
    target && ({ kind: 'local', targetId: target.id, folder: at.folder ?? null } as const);
  const launch =
    hooked && seat && place
      ? await channelLaunch(session, hooked, where, place, (member) => (seat.member = member))
      : hooked;
  const result = await connectWithLaunch(session, null, false, { launch });
  noteAgentStart(session, launch, result, !!seat?.member);
  if (result === 'noPrompt' && launch)
    session.notice(tr('app.useAgentLaunch.notTypedRestored', { line: launch.command }));
  const { status, message } = session.snapshot();
  if (!at.folder || status !== 'error') return void at.launched?.(result);
  if (!at.restored) return failed(currentTranslation().render(message));
  // Away from its folder, a restored agent would continue another conversation: none is typed.
  await session.reconnect(null, session.profile);
  session.notice(tr('app.tabOpening.savedFolderOpenedHome', { reason: message }));
  at.launched?.('ended');
}

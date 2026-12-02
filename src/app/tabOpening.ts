import type { TabStart } from '../features/terminal/launch';
import { TerminalSession, type LocalTarget } from '../features/terminal/session';
import { localTargetOf } from '../features/terminal/sessionKind';
import { localTransport } from '../features/terminal/transport';
import type { Profile } from '../lib/ipc';
import { currentTranslation } from '../lib/i18n';
import type { ThemeDefinition } from '../themes/contract';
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
export type Opening = TabStart & { beside?: Beside };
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

/** A tab on one of this PC's shells, not started yet. */
export const localSession = (target: LocalTarget, at: LocalOpening, theme: ThemeDefinition) =>
  new TerminalSession(
    localTabProfile(target, at.cluster),
    theme,
    () => {},
    localTransport(target, at.folder),
  );

/**
 * Starts a local tab. One that was to start in a folder leaves no tab behind when it cannot,
 * for example because the folder is gone: `failed` gets the reason and closes the tab.
 */
export async function startLocal(
  session: TerminalSession,
  folder: string | undefined,
  failed: (message: string) => void,
) {
  await session.connect(null);
  const { status, message } = session.snapshot();
  if (folder && status === 'error') failed(currentTranslation().render(message));
}

import type { SessionLinks } from '../features/agentMonitor/sessionMenu';
import type { TerminalSession } from '../features/terminal/session';
import { localTargetOf } from '../features/terminal/sessionKind';
import type { LocalCatalog, LocalTarget } from '../features/terminal/sessionTypes';
import { tr } from '../lib/i18n';
import { call, UserError, type Profile } from '../lib/ipc';
import { channelChosen } from '../features/agents/agentHere';
import { channelProgramOf } from './agentChannelLaunch';
import { machineTab } from './agentSources';
import { openHereBlocked, type FolderTerminal } from './folderActions';
import { agentOpening } from './folderFavorites';
import { placeOf, sessionRef, type Opening, type TabPlace } from './tabOpening';
import type { Workspace } from './useWorkspaceLayout';

type Links = {
  sessions: readonly TerminalSession[];
  profiles: readonly Profile[];
  workspace: Pick<Workspace, 'open'>;
  folders: Pick<FolderTerminal, 'openHere'>;
  openTab: (place: TabPlace, opening: Opening) => void;
  /** This PC's shells and WSL distributions, asked when a machine has no tab to copy. */
  locals?: () => Promise<readonly LocalTarget[]>;
};

const askLocals = async () => (await call<LocalCatalog>('local_targets')).targets;

/** A continued session joins the agent channel when its agent's last start did (AW.10). */
const joins = (line: string) => {
  const program = channelProgramOf(line);
  return !!program && channelChosen(program);
};

/**
 * The shell of this PC (`local`) or of a WSL distribution (`wsl:<name>`) that a new tab opens: the
 * one a tab of that machine has, else the first shell of this PC or the distribution itself.
 */
export function localTargetFor(
  machine: string,
  tab: LocalTarget | undefined,
  targets: readonly LocalTarget[],
): LocalTarget | undefined {
  if (tab) return tab;
  return machine === 'local'
    ? targets.find((t) => t.kind === 'shell')
    : targets.find((t) => t.id === machine);
}

/**
 * What the agent monitor reaches in the app: a machine's tab, a terminal in a session's folder, and
 * a new tab that continues an ended session in its folder (folder favorites open the same way). This
 * PC and a WSL distribution get a new tab even without one open; a server only through the saved
 * session of a connected tab.
 */
export function agentMonitorLinks({
  sessions,
  profiles,
  workspace,
  folders,
  openTab,
  locals = askLocals,
}: Links): SessionLinks {
  return {
    tabOf: (machine) => {
      const tab = machineTab(sessions, machine);
      return tab ? () => workspace.open(sessionRef(tab)) : null;
    },
    terminalAt: (machine, folder) => {
      const tab = machineTab(sessions, machine);
      return tab && !openHereBlocked(tab) ? () => folders.openHere(tab, folder) : null;
    },
    resumeAt: (machine, folder, line) => {
      const tab = machineTab(sessions, machine);
      if (machine.startsWith('ssh:')) {
        if (!tab || openHereBlocked(tab)) return null;
        const saved = profiles.find((p) => p.id === tab.profile.id) ?? tab.profile;
        const place = placeOf(tab, saved);
        return async () =>
          openTab(place, agentOpening(place, folder, line, undefined, joins(line)));
      }
      return async () => {
        const own = tab && localTargetOf(tab);
        const target = localTargetFor(machine, own, own ? [] : await locals());
        if (!target) throw new UserError(tr('agentMonitor.resumeNoShell', { machine }));
        const place: TabPlace = { kind: 'local', target };
        openTab(place, agentOpening(place, folder, line, undefined, joins(line)));
      };
    },
  };
}

import { useState } from 'react';
import { AgentLaunchDialog, AgentNotTypedDialog } from '../features/agents/AgentLaunchDialog';
import { AgentHereDialog } from '../features/agents/AgentHereDialog';
import type { AgentCommand } from '../features/agents/agentHere';
import { connectWithLaunch, firstLine } from '../features/terminal/launch';
import type { TerminalSession } from '../features/terminal/session';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import type { Profile, TerminalLaunch } from '../lib/ipc';
import { tr } from '../lib/i18n';
import { channelLaunch } from './agentChannelLaunch';
import { hookedLaunch } from './agentHookLaunch';
import { noteAgentStart } from './agentRestore';
import { noteAgentFolder } from './agentTabFolder';
import {
  agentOpening,
  favoriteCommand,
  favoritePlaceOf,
  keepFavorite,
  placeNameOf,
  tabPlaceOf,
  type FavoriteActions,
  type FolderFavorite,
} from './folderFavorites';
import { FolderFavoriteDialog } from './FolderFavoriteDialog';
import { folderOf, type Opening, type TabPlace } from './tabOpening';
import type { Beside } from './useWorkspaceLayout';

const serverShell = { shell: 'posix', remote: true } as const;

/**
 * A server's start, with the status hooks when it starts Claude Code (AW.1). An agent that joins
 * the agent channel (AW.10) does so once the connection is up, as its forward and token file need
 * it; a tmux session takes its line before that and stays out.
 */
async function serverStart(
  session: TerminalSession,
  start: Opening,
): Promise<{ start: Opening; joined: () => boolean }> {
  const alone = () => false;
  if (!start.launch || session.kind !== 'ssh') return { start, joined: alone };
  const launch = await hookedLaunch(start.launch, serverShell);
  if (!start.channel) return { start: { ...start, launch }, joined: alone };
  if (session.profile.tmuxSession) {
    session.notice(tr('agents.agentHere.channelTmux'));
    return { start: { ...start, launch }, joined: alone };
  }
  let joined = false;
  const ready = (typed: TerminalLaunch) =>
    channelLaunch(
      session,
      typed,
      serverShell,
      { kind: 'ssh', connectionId: session.connectionId, folder: typed.folder },
      () => (joined = true),
    );
  return { start: { ...start, launch, ready }, joined: () => joined };
}

const placeName = (place: TabPlace) =>
  place.kind === 'local' ? place.target.name : place.profile.name;

/** A tmux session outlives its connection, and with it the agent's place in the channel. */
const channelBlocked = (place: TabPlace) =>
  place.kind === 'saved' && place.profile.tmuxSession
    ? tr('agents.agentHere.channelTmux')
    : undefined;

type Here = {
  place: TabPlace;
  /** None for a folder of this PC's files while no tab is open. */
  session?: TerminalSession;
  agent: AgentCommand;
  beside?: Beside;
  /** Where to start instead of the tab's own folder, such as a worktree's. */
  folder?: string;
};

/**
 * Starting an agent: the confirmation from the agent presets, then a new terminal tab that runs
 * the command once. The two features meet only here. A tab that only starts in a folder connects
 * the same way, and shows the same note when its line could not be typed. From a tab's menu, the
 * agent starts on the same target in the folder that tab's shell is in, and that start can be kept
 * as a folder favorite of the connection tree.
 */
export function useAgentLaunch(
  open: (place: TabPlace, opening: Opening) => void,
  profiles: readonly Profile[],
  locals: readonly LocalTarget[],
) {
  const [asking, setAsking] = useState<{ profile: Profile; folder?: string } | null>(null);
  const [here, setHere] = useState<Here | null>(null);
  const [editing, setEditing] = useState<FolderFavorite | null>(null);
  /** The place and folder a new favorite starts from, if any. */
  const [adding, setAdding] = useState<Parameters<FavoriteActions['add']> | null>(null);
  const [missed, setMissed] = useState<{ session: TerminalSession; line: string } | null>(null);
  const favorites: FavoriteActions = {
    start: (f) => {
      const place = tabPlaceOf(f, profiles, locals);
      if (!place) return null;
      return () =>
        open(place, agentOpening(place, f.folder, favoriteCommand(f), undefined, f.agent.channel));
    },
    edit: setEditing,
    add: (from) => setAdding([from]),
  };
  const ask = (profile: Profile, folder?: string) => setAsking({ profile, folder });
  const herePlace = here && favoritePlaceOf(here.place);
  const editingBlocked = ({ place }: FolderFavorite) =>
    place.kind === 'saved' && profiles.find((p) => p.id === place.profileId)?.tmuxSession
      ? tr('agents.agentHere.channelTmux')
      : undefined;
  return {
    /** Asks first; `folder` comes from the file tree, otherwise the user may type one. */
    ask,
    /** What the connection tree shows and starts. */
    tree: { ask, favorites },
    here: (
      place: TabPlace,
      session: TerminalSession | undefined,
      agent: AgentCommand,
      beside?: Beside,
      folder?: string,
    ) => setHere({ place, session, agent, beside, folder }),
    connect(session: TerminalSession, secret: string | null, remember: boolean, at: Opening) {
      at.opened?.(session);
      noteAgentFolder(session, at);
      void serverStart(session, at).then(async ({ start, joined }) => {
        const result = await connectWithLaunch(session, secret, remember, start);
        noteAgentStart(session, start.launch, result, joined());
        at.launched?.(result);
        if (result !== 'noPrompt') return;
        const line = firstLine(start);
        // A restored workspace opens many tabs at once; each says it in its own tab instead.
        if (start.restored) session.notice(tr('app.useAgentLaunch.notTypedRestored', { line }));
        else setMissed({ session, line });
      });
    },
    dialogs: (
      <>
        {asking && (
          <AgentLaunchDialog
            profile={asking.profile}
            folder={asking.folder}
            start={(launch, channel) => {
              setAsking(null);
              const opening = { launch, ...(channel ? { channel: true as const } : {}) };
              open({ kind: 'saved', profile: asking.profile }, opening);
            }}
            close={() => setAsking(null)}
          />
        )}
        {here && (
          <AgentHereDialog
            agent={here.agent}
            sessionName={here.session?.profile.name ?? placeName(here.place)}
            remote={here.place.kind === 'saved'}
            folder={here.folder ?? (here.session && folderOf(here.session))}
            favorite={herePlace ? { kind: 'offer' } : undefined}
            channelBlocked={channelBlocked(here.place)}
            start={({ command, folder, choice, favorite }) => {
              if (herePlace && favorite !== null) {
                const agent = { ...choice, program: here.agent };
                const id = crypto.randomUUID();
                const failed = keepFavorite({
                  id,
                  name: favorite,
                  place: herePlace,
                  folder,
                  agent,
                });
                if (failed) return failed;
              }
              setHere(null);
              const { place, beside } = here;
              open(place, agentOpening(place, folder, command, beside, choice.channel));
            }}
            close={() => setHere(null)}
          />
        )}
        {(adding || editing?.chat) && (
          <FolderFavoriteDialog
            from={adding?.[0]}
            favorite={editing ?? undefined}
            profiles={profiles}
            locals={locals}
            keep={keepFavorite}
            close={() => {
              setAdding(null);
              setEditing(null);
            }}
          />
        )}
        {editing && !editing.chat && (
          <AgentHereDialog
            agent={editing.agent.program}
            sessionName={placeNameOf(editing.place, profiles, locals)}
            remote={editing.place.kind === 'saved'}
            folder={editing.folder}
            favorite={{ kind: 'edit', name: editing.name, choice: editing.agent }}
            channelBlocked={editingBlocked(editing)}
            start={({ folder, choice, favorite }) => {
              const agent = { ...choice, program: editing.agent.program };
              const failed = keepFavorite({
                ...editing,
                name: favorite ?? editing.name,
                folder,
                agent,
              });
              if (failed) return failed;
              setEditing(null);
            }}
            close={() => setEditing(null)}
          />
        )}
        {missed && (
          <AgentNotTypedDialog
            sessionName={missed.session.profile.name}
            line={missed.line}
            copy={() => missed.session.copyText(missed.line)}
            close={() => setMissed(null)}
          />
        )}
      </>
    ),
  };
}

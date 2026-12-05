import { useState } from 'react';
import { AgentLaunchDialog, AgentNotTypedDialog } from '../features/agents/AgentLaunchDialog';
import { AgentHereDialog } from '../features/agents/AgentHereDialog';
import type { AgentCommand } from '../features/agents/agentHere';
import { connectWithLaunch, firstLine } from '../features/terminal/launch';
import type { TerminalSession } from '../features/terminal/session';
import type { Profile } from '../lib/ipc';
import { tr } from '../lib/i18n';
import { folderOf, type Opening, type TabPlace } from './tabOpening';
import type { Beside } from './useWorkspaceLayout';

type Here = { place: TabPlace; session: TerminalSession; agent: AgentCommand; beside?: Beside };

/**
 * Starting an agent: the confirmation from the agent presets, then a new terminal tab that runs
 * the command once. The two features meet only here. A tab that only starts in a folder connects
 * the same way, and shows the same note when its line could not be typed. From a tab's menu, the
 * agent starts on the same target in the folder that tab's shell is in.
 */
export function useAgentLaunch(open: (place: TabPlace, opening: Opening) => void) {
  const [asking, setAsking] = useState<{ profile: Profile; folder?: string } | null>(null);
  const [here, setHere] = useState<Here | null>(null);
  const [missed, setMissed] = useState<{ session: TerminalSession; line: string } | null>(null);
  return {
    /** Asks first; `folder` comes from the file tree, otherwise the user may type one. */
    ask: (profile: Profile, folder?: string) => setAsking({ profile, folder }),
    here: (place: TabPlace, session: TerminalSession, agent: AgentCommand, beside?: Beside) =>
      setHere({ place, session, agent, beside }),
    connect(session: TerminalSession, secret: string | null, remember: boolean, start: Opening) {
      start.opened?.(session);
      void connectWithLaunch(session, secret, remember, start).then((result) => {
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
            start={(launch) => {
              setAsking(null);
              open({ kind: 'saved', profile: asking.profile }, { launch });
            }}
            close={() => setAsking(null)}
          />
        )}
        {here && (
          <AgentHereDialog
            agent={here.agent}
            sessionName={here.session.profile.name}
            remote={here.place.kind === 'saved'}
            folder={folderOf(here.session)}
            start={(command, folder) => {
              setHere(null);
              const { place, beside } = here;
              // A server shell gets `cd` and the command in one line; this PC's starts in the folder.
              open(
                place,
                place.kind === 'saved'
                  ? { beside, launch: { folder, command } }
                  : { beside, folder: folder || undefined, launch: { folder: '', command } },
              );
            }}
            close={() => setHere(null)}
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

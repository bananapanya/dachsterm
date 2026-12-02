import { useState } from 'react';
import { AgentLaunchDialog, AgentNotTypedDialog } from '../features/agents/AgentLaunchDialog';
import { connectWithLaunch, firstLine } from '../features/terminal/launch';
import type { TerminalSession } from '../features/terminal/session';
import type { Profile, TerminalLaunch } from '../lib/ipc';
import { tr } from '../lib/i18n';
import type { Opening } from './tabOpening';

/**
 * Starting an agent: the confirmation from the agent presets, then a new terminal tab that runs
 * the command once. The two features meet only here. A tab that only starts in a folder connects
 * the same way, and shows the same note when its line could not be typed.
 */
export function useAgentLaunch(open: (profile: Profile, launch: TerminalLaunch) => void) {
  const [asking, setAsking] = useState<{ profile: Profile; folder?: string } | null>(null);
  const [missed, setMissed] = useState<{ session: TerminalSession; line: string } | null>(null);
  return {
    /** Asks first; `folder` comes from the file tree, otherwise the user may type one. */
    ask: (profile: Profile, folder?: string) => setAsking({ profile, folder }),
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
              open(asking.profile, launch);
            }}
            close={() => setAsking(null)}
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

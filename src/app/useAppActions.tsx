import { useState } from 'react';
import { Dialog } from '../components/Dialog';
import { CommandPanel } from '../features/terminal/CommandPanel';
import type { TerminalSession } from '../features/terminal/session';
import { TunnelPanel } from '../features/tunnels/TunnelPanel';
import type { Profile } from '../lib/ipc';
import { actionFor, type ActionContext } from './actionCatalog';
import { useAppShortcuts, type AppShortcut } from './appShortcuts';
import { ShortcutList } from './ShortcutList';

type Panel = 'commands' | 'tunnels' | 'help';

/**
 * Runs the app actions from their keys and the title bar, and holds the panels only they open.
 * What each action does is in `actionCatalog.ts`.
 */
export function useAppActions({
  context,
  keptByContent,
  closeTab,
  sessions,
  profiles,
}: {
  context: Omit<ActionContext, 'open'> & { open: Omit<ActionContext['open'], Panel> };
  /** A shortcut the focused content uses itself right now. */
  keptByContent: (shortcut: AppShortcut) => boolean;
  /** False when there was no tab to close. */
  closeTab: () => boolean;
  sessions: TerminalSession[];
  profiles: Profile[];
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const full: ActionContext = {
    ...context,
    open: {
      ...context.open,
      commands: () => setPanel('commands'),
      tunnels: () => setPanel('tunnels'),
      help: () => setPanel('help'),
    },
  };
  const run = (shortcut: AppShortcut) => {
    const entry = actionFor(shortcut);
    // A blocked action did nothing before it had a reason to give, and the keys stay quiet.
    if (entry && !entry.blocked?.(full)) entry.run(full);
  };
  useAppShortcuts(keptByContent, run, closeTab);
  const close = () => setPanel(null);
  const { selected } = context;
  return {
    run,
    dialogs: (
      <>
        {panel === 'commands' && (
          <CommandPanel sessions={sessions} active={selected?.tabId} close={close} />
        )}
        {panel === 'help' && (
          <Dialog
            title="키보드 단축키"
            description="대화상자가 열려 있을 때는 앱 단축키가 동작하지 않습니다."
            size="small"
            close={close}
          >
            <ShortcutList />
          </Dialog>
        )}
        {panel === 'tunnels' && (
          <TunnelPanel
            // Tunnels run over an SSH connection, which a pod or local shell tab does not have.
            session={selected?.kind === 'pod' || selected?.kind === 'local' ? undefined : selected}
            sessions={sessions}
            profiles={profiles}
            close={close}
          />
        )}
      </>
    ),
  };
}

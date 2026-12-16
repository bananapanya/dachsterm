// Isolated UI fixture. This is not part of the production entry point and reads no machine.
import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { AgentMonitorScreen } from '../../../src/features/agentMonitor/AgentMonitorScreen';
import type { ReviewedSession } from '../../../src/features/agentMonitor/sessionMenu';
import type { Snapshot } from '../../../src/features/agentMonitor/types';
import type { ChannelState } from '../../../src/lib/agentChannel';
import { UserError } from '../../../src/lib/ipc';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme, selectTheme } from '../../../src/themes/store';
import { installWindowAppearance } from '../../../src/themes/windowAppearance';
import '../../../src/app/styles.css';
import { sampleSnapshot, withCodex, withMessages } from './agent-monitor-data';
import { liveFeed } from './agent-monitor-live';

declare global {
  interface Window {
    __setSnapshot: (snapshot: Snapshot | null) => void;
    __sampleSnapshot: (now: number) => Snapshot;
    /** What "continue this session" asked to open, newest last. */
    __resumed: { machine: string; folder: string; line: string }[];
    /** The agent channel as the screen sees it, and what its menu asked of it. */
    __setChannel: (state: ChannelState) => void;
    __channelCalls: string[];
    /** The sessions whose change review was asked for, newest last. */
    __reviewed: ReviewedSession[];
  }
}
const noChannel: ChannelState = { port: null, paused: null, members: [], messages: [] };

const params = new URLSearchParams(location.search);
const theme = params.get('theme');
// `?live` feeds new events every 1.5 seconds; `&usage=90` sets the five-hour usage; `&ended` adds
// the ended sessions under the table; `&codex` adds Codex sessions and usage; `&messages` adds
// messages between agents.
const live = params.has('live');
const sample = (now: number): Snapshot => {
  const base = sampleSnapshot(now);
  const codex = params.has('codex') ? withCodex(base, now) : base;
  const snapshot = params.has('messages') ? withMessages(codex, now) : codex;
  return params.has('ended') ? snapshot : { ...snapshot, ended: [] };
};
const usage = params.get('usage');
if (theme) selectTheme(theme);
applyTheme(getCurrentTheme());
// The window's transparency and glass settings, as the app installs them.
installWindowAppearance();
window.__sampleSnapshot = sample;
window.__resumed = [];
window.__channelCalls = [];
window.__reviewed = [];

function Fixture() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() => sample(Date.now()));
  // At once, effects included: a test knows that the next frame draws the new snapshot.
  window.__setSnapshot = (next) => flushSync(() => setSnapshot(next));
  const [channel, setChannel] = useState(noChannel);
  window.__setChannel = setChannel;
  useEffect(() => {
    if (!live) return;
    const next = liveFeed(Date.now(), usage === null ? null : Number(usage));
    const timer = setInterval(() => setSnapshot(next(Date.now())), 1500);
    return () => clearInterval(timer);
  }, []);
  return (
    <AgentMonitorScreen
      snapshot={snapshot}
      visible
      note={null}
      channel={{
        state: channel,
        leave: (member) => window.__channelCalls.push(`leave ${member}`),
        resume: () => window.__channelCalls.push('resume'),
        refresh: () => {},
      }}
      links={{
        // Only the SSH server's session, the last one, has a tab.
        tabOf: (machine) => (machine === 'ssh:c1' ? () => {} : null),
        terminalAt: () => null,
        // A WSL distribution's shell cannot be found, to show why continuing failed.
        resumeAt: (machine, folder, line) => async () => {
          if (machine.startsWith('wsl:')) throw new UserError(`no shell of ${machine}`);
          window.__resumed.push({ machine, folder, line });
        },
        // A server reviews only through its connected tab, which only `ssh:c1` has.
        reviewAt: (session) =>
          session.machine.startsWith('ssh:') && session.machine !== 'ssh:c1'
            ? null
            : async () => void window.__reviewed.push(session),
      }}
    />
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);

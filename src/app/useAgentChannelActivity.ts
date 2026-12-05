import { listen } from '@tauri-apps/api/event';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { terminalPreferences } from '../features/terminal/preferences';
import type { TerminalSession } from '../features/terminal/session';
import { reportActivity } from '../lib/activity';
import {
  channelEvent,
  channelInput,
  channelSnapshot,
  parseChannelNotice,
  subscribeChannel,
  type ChannelNotice,
} from '../lib/agentChannel';
import { tr } from '../lib/i18n';
import { desktop } from '../lib/ipc';

/** Typing in a member's tab is said to the channel at most this often. */
const INPUT_EVERY_MS = 3000;
const pausedOwner = {};

function reportMessage(
  notice: Extract<ChannelNotice, { kind: 'message' }>,
  sessions: readonly TerminalSession[],
) {
  const session = sessions.find((s) => s.tabId === notice.to.tab);
  const between = tr('app.agentChannel.between', { from: notice.from.name, to: notice.to.name });
  session?.programStatus.channelMessage(between);
  reportActivity(
    {
      source: 'agent',
      level: 'info',
      title: tr('app.agentChannel.messageTitle', { name: notice.to.name }),
      // Who wrote to whom: the message itself stays for its reader.
      body: between,
      open: session ? { kind: 'tab', tab: { kind: 'session', tabId: session.tabId } } : undefined,
    },
    {
      owner: session ?? pausedOwner,
      seen: false,
      os: terminalPreferences().osNotifications && !document.hasFocus(),
    },
  );
}

function reportPaused([first, second]: [string, string]) {
  reportActivity(
    {
      source: 'agent',
      level: 'attention',
      title: tr('app.agentChannel.pausedTitle'),
      body: tr('app.agentChannel.pausedBody', { first, second }),
      open: { kind: 'agentMonitor' },
    },
    { owner: pausedOwner, seen: false, os: terminalPreferences().osNotifications },
  );
}

/**
 * The agent channel (AW.10) in the main window: a message marks the receiving tab and the activity
 * list, a stopped channel is pointed out, and typing in a member's tab tells the channel the user
 * is there, which starts its exchanges' count again.
 */
export function useAgentChannelActivity(sessions: readonly TerminalSession[]) {
  const current = useRef(sessions);
  useEffect(() => {
    current.current = sessions;
  }, [sessions]);
  useEffect(() => {
    if (!desktop) return;
    const stop = listen<unknown>(channelEvent, (event) => {
      const notice = parseChannelNotice(event.payload);
      if (notice?.kind === 'message') reportMessage(notice, current.current);
      if (notice?.kind === 'paused') reportPaused(notice.between);
    });
    return () => void stop.then((unlisten) => unlisten());
  }, []);
  const { members } = useSyncExternalStore(subscribeChannel, channelSnapshot);
  useEffect(() => {
    const stops = members.flatMap(({ member, tab }) => {
      const session = sessions.find((s) => s.tabId === tab);
      if (!session || (session.kind !== 'local' && session.kind !== 'ssh')) return [];
      let last = 0;
      const typed = session.terminal.onData(() => {
        const now = Date.now();
        if (now - last < INPUT_EVERY_MS) return;
        last = now;
        channelInput(member).catch(() => {
          // A member that left has nothing to reset.
        });
      });
      return [() => typed.dispose()];
    });
    return () => stops.forEach((stop) => stop());
  }, [members, sessions]);
}

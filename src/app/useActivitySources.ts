import { useEffect, useRef } from 'react';
import { watchChatActivity } from '../features/chat/chatActivity';
import { chatName } from '../features/chat/chatPlace';
import type { ChatSession } from '../features/chat/chatSession';
import {
  finishedText,
  transferEvents,
  type TransferEvent,
  type TransferMemory,
} from '../features/files/transferActivity';
import type { Transfer } from '../features/files/TransferQueue';
import { terminalPreferences } from '../features/terminal/preferences';
import type { TerminalSession } from '../features/terminal/session';
import { notificationTitle } from '../features/terminal/terminalNotify';
import type { TunnelStatus } from '../features/tunnels/serverPorts';
import { tunnelEvents, type TunnelEvent } from '../features/tunnels/tunnelActivity';
import { useUpdateStatus } from '../features/updates/updateState';
import { listenToWindows, recordActivity, reportActivity } from '../lib/activity';
import { tr } from '../lib/i18n';
import { call, desktop } from '../lib/ipc';
import { runningTunnels } from './runningTunnels';
import { useAgentChannelActivity } from './useAgentChannelActivity';
import { useLimitActivity } from './useLimitActivity';

/** The switch for OS notifications of program states also covers the app's other events. */
const osAllowed = () => terminalPreferences().osNotifications;
const pollMs = 2000;
const transferOwner = {};
const tunnelOwner = {};

const titled = (name: string | undefined, what: string) => (name ? `${name} — ${what}` : what);

function reportTransfer(event: TransferEvent, sessions: readonly TerminalSession[]) {
  const first = event.kind === 'failed' ? event.transfer : event.transfers[0];
  const name = sessions.find((s) => s.profile.id === first.profileId)?.profile.name;
  const open = {
    kind: 'transfers',
    profileId: first.profileId,
    connectionId: first.connectionId,
  } as const;
  if (event.kind === 'failed')
    return reportActivity(
      {
        source: 'transfer',
        level: 'error',
        title: titled(name, tr('app.useActivitySources.transferFailed')),
        body: [first.name, first.message].filter(Boolean).join(' · '),
        open,
      },
      // The file view shows a failure only while it is open, so it stays unread.
      { owner: transferOwner, seen: false, os: osAllowed() && !document.hasFocus() },
    );
  reportActivity(
    {
      source: 'transfer',
      level: 'info',
      title: titled(name, tr('app.useActivitySources.transferDone')),
      body: finishedText(event.transfers),
      open,
    },
    { owner: transferOwner, seen: document.hasFocus(), os: osAllowed() },
  );
}

function reportTunnel({ kind, tunnel }: TunnelEvent, sessions: readonly TerminalSession[]) {
  // A tab the user closed ends its tunnels too; only a tab still open lost its connection.
  if (
    tunnel.ended === 'disconnected' &&
    !sessions.some((s) => s.connectionId === tunnel.connectionId)
  )
    return;
  reportActivity(
    {
      source: 'tunnel',
      level: kind === 'failed' ? 'error' : 'attention',
      title: titled(
        tunnel.name,
        tr(
          kind === 'failed'
            ? 'app.useActivitySources.tunnelFailed'
            : 'app.useActivitySources.tunnelLost',
        ),
      ),
      body: tunnel.message,
      open: { kind: 'tunnels' },
    },
    { owner: tunnelOwner, seen: false, os: osAllowed() && !document.hasFocus() },
  );
}

/**
 * Transfers and tunnels run in the backend with no tab to report from, so the main window reads
 * them, one request after another, and compares each reading with the last.
 */
function useBackgroundActivity(sessions: readonly TerminalSession[]) {
  const current = useRef(sessions);
  useEffect(() => {
    current.current = sessions;
  }, [sessions]);
  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let transfers: TransferMemory | null = null;
    let tunnels: ReadonlyMap<string, string> | null = null;
    const poll = async () => {
      try {
        const [queue, running] = await Promise.all([
          call<Transfer[]>('transfer_list'),
          call<TunnelStatus[]>('tunnel_list'),
        ]);
        if (!alive) return;
        runningTunnels.set(running);
        const t = transferEvents(transfers, queue);
        transfers = t.memory;
        t.events.forEach((event) => reportTransfer(event, current.current));
        const u = tunnelEvents(tunnels, running);
        tunnels = u.memory;
        u.events.forEach((event) => reportTunnel(event, current.current));
      } catch {
        // The next reading tries again; only what began and ended in between is missed.
      }
      if (alive) timer = setTimeout(() => void poll(), pollMs);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);
}

/** A new version, once per version. The title bar points it out as well. */
function useUpdateActivity() {
  const status = useUpdateStatus();
  const version = status?.phase.state === 'available' ? status.phase.version : null;
  const reported = useRef<string | null>(null);
  useEffect(() => {
    if (!version || reported.current === version) return;
    reported.current = version;
    recordActivity(
      {
        source: 'update',
        level: 'info',
        title: tr('app.useActivitySources.newVersion', { version }),
        body: tr('app.useActivitySources.installFromSettings'),
        open: { kind: 'update' },
      },
      false,
    );
  }, [version]);
}

/** Everything the main window's activity list hears of besides the tabs' own reports. */
export function useActivitySources(sessions: readonly TerminalSession[]) {
  useEffect(() => listenToWindows(), []);
  useBackgroundActivity(sessions);
  useUpdateActivity();
  useLimitActivity();
  useAgentChannelActivity(sessions);
}

/** A chat's waits and finished turns (AC.4), as the list and OS notifications show them. */
export function useChatActivity(
  chats: readonly { id: string; session: ChatSession }[],
  focused: string | undefined,
) {
  const focusedRef = useRef(focused);
  useEffect(() => {
    focusedRef.current = focused;
  }, [focused]);
  useEffect(() => {
    const stops = chats.map(({ id, session }) =>
      watchChatActivity(session, (event) =>
        reportActivity(
          {
            source: 'chat',
            level: event.kind === 'blocked' ? 'attention' : 'info',
            title: notificationTitle(chatName(session), event.kind),
            body: event.kind === 'blocked' ? event.detail : '',
            open: { kind: 'tab', tab: { kind: 'chat', id } },
          },
          {
            owner: session,
            seen: document.hasFocus() && focusedRef.current === id,
            os: osAllowed(),
          },
        ),
      ),
    );
    return () => stops.forEach((stop) => stop());
  }, [chats]);
}

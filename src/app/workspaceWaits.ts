import type { TerminalSession } from '../features/terminal/session';
import type { TunnelConfig } from '../features/tunnels/tunnelConfig';
import type { PlannedTab, RestorePlan } from './workspaceRestore';

export type PlannedChat = Extract<PlannedTab, { kind: 'chat' }>;
type Watched = Pick<TerminalSession, 'profile' | 'subscribe' | 'disposed'> & {
  snapshot(): { status: string };
};
/** What waits for a restored terminal of one saved session to connect. */
type Waiting = { tunnels: TunnelConfig[]; chats: PlannedChat[] };

export type WaitActions<S> = {
  /** Starts a saved tunnel on the session's connection. */
  tunnel: (config: TunnelConfig, session: S) => void;
  /** Opens a chat, sharing `session`'s connection when given. */
  chat: (chat: PlannedChat, session?: S) => void;
};

/**
 * Splits what a restore starts besides its terminal tabs (IX.9): chats on a session whose terminal
 * tab the plan opens wait for it, so they share its connection; other chats open at once. Chosen
 * tunnels always wait: they need the connection. The plan only keeps tunnels of opened sessions.
 */
export function afterConnect(plan: RestorePlan, chosen: { chats: boolean; tunnels: string[] }) {
  const terminals = new Set(
    plan.tabs.flatMap((t) =>
      t.kind === 'saved' && t.profile.protocol === 'ssh' ? [t.profile.id] : [],
    ),
  );
  const waits = new Map<string, Waiting>();
  const wait = (id: string) => {
    if (!waits.has(id)) waits.set(id, { tunnels: [], chats: [] });
    return waits.get(id)!;
  };
  const now: PlannedChat[] = [];
  for (const tab of plan.tabs) {
    if (tab.kind !== 'chat' || !chosen.chats) continue;
    if (tab.profile && terminals.has(tab.profile.id)) wait(tab.profile.id).chats.push(tab);
    else now.push(tab);
  }
  for (const config of plan.tunnels)
    if (chosen.tunnels.includes(config.id)) wait(config.profileId).tunnels.push(config);
  return { now, waits };
}

/**
 * Lets a session's waiting chats and tunnels go once one of its restored terminal tabs connects.
 * A tab that fails or closes first lets the chats open on their own connection, as a new chat does;
 * the tunnels keep waiting, since only a connection can carry them (a reconnect still does).
 * `stop` drops whatever still waits, as opening another workspace does.
 */
export class RestoreWaits<S extends Watched> {
  private stops: (() => void)[] = [];
  constructor(
    private waits: Map<string, Waiting>,
    private act: WaitActions<S>,
  ) {}

  /** A restored terminal tab now exists. */
  watch(session: S) {
    const waiting = this.waits.get(session.profile.id);
    if (!waiting) return;
    const check = () => {
      const { status } = session.snapshot();
      if (status === 'connected' && !session.disposed) {
        for (const config of waiting.tunnels.splice(0)) this.act.tunnel(config, session);
        for (const chat of waiting.chats.splice(0)) this.act.chat(chat, session);
      } else if (status === 'error' || status === 'closed' || session.disposed) {
        for (const chat of waiting.chats.splice(0)) this.act.chat(chat);
      }
      if (!waiting.tunnels.length && !waiting.chats.length) stop();
    };
    const unsubscribe = session.subscribe(check);
    const stop = () => {
      unsubscribe();
      this.stops = this.stops.filter((s) => s !== stop);
    };
    this.stops.push(stop);
    check();
  }

  stop() {
    this.stops.splice(0).forEach((s) => s());
    this.waits.clear();
  }
}

import type { Delivery } from '../features/git/review';
import { inputReach } from '../features/terminal/broadcastStatus';
import type { TerminalSession } from '../features/terminal/session';
import type { HandoffOf } from '../lib/handoff';
import { tabMachine } from './agentSources';

type Place = HandoffOf<'askAgent'>['place'];

/** Where a review's comments go. */
export type ReviewTarget =
  /** The terminal the review was opened from, on the connection it had then. */
  | { kind: 'tab'; tabId: string; connectionId: string }
  /**
   * An agent session the monitor showed (AW.5): the tab or the chat running it when the comments
   * are sent. `chat` is the place a chat of it would be in, or null where no chat runs (WSL).
   */
  | { kind: 'agent'; machine: string; sessionId: string; chat: Place | null };

export type DeliveryTab = Pick<
  TerminalSession,
  'tabId' | 'kind' | 'connectionId' | 'localTarget' | 'snapshot' | 'programStatus'
>;

/**
 * The tab whose agent runs the session on that machine: the one its hooks reported (AW.1), or the
 * one this PC found it running in (AW.2).
 */
export const agentTab = <T extends DeliveryTab>(
  tabs: readonly T[],
  machine: string,
  sessionId: string,
) =>
  tabs.find(
    (t) => tabMachine(t) === machine && t.programStatus.agentSession()?.sessionId === sessionId,
  );

/** Why a tab cannot take a paste now, or null when it can. */
export function pasteBlock(tab: DeliveryTab | undefined, connectionId: string): Delivery | null {
  if (!tab) return 'closed';
  if (tab.connectionId !== connectionId) return 'changed';
  if (tab.snapshot().status !== 'connected') return 'disconnected';
  if (inputReach(tab.connectionId) > 1) return 'shared';
  return null;
}

/**
 * Where the comments go: the review's own terminal, or for an agent session the tab running it,
 * else the chat running it. `unknown` leaves them to the clipboard. Nothing presses Enter.
 */
export function deliverReview<T extends DeliveryTab>(
  target: ReviewTarget,
  {
    tabs,
    paste,
    ask,
  }: {
    tabs: readonly T[];
    paste: (tab: T) => void;
    /** Fills the chat running the session; false when no open chat does. */
    ask: (place: Place, sessionId: string) => boolean;
  },
): Delivery {
  if (target.kind === 'tab') {
    const tab = tabs.find((t) => t.tabId === target.tabId);
    const blocked = pasteBlock(tab, target.connectionId);
    if (blocked || !tab) return blocked ?? 'closed';
    paste(tab);
    return 'sent';
  }
  const tab = agentTab(tabs, target.machine, target.sessionId);
  if (tab) {
    const blocked = pasteBlock(tab, tab.connectionId);
    if (blocked) return blocked;
    paste(tab);
    return 'sent';
  }
  if (target.chat && ask(target.chat, target.sessionId)) return 'chat';
  return 'unknown';
}

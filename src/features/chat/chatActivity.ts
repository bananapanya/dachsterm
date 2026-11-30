import type { ChatSession } from './chatSession';
import type { ChatPhase } from './chatState';
import { chatSummary, type ChatSummary } from './chatStatus';

/** What the activity list records of a chat: the agent began to wait for the user, or finished. */
export type ChatEvent = { kind: 'blocked'; detail: string } | { kind: 'done' };

/**
 * One event per change. A wait is recorded when it begins, not again while it lasts: the agent
 * list shows the waiting itself. A turn is done when work stops and nothing is asked.
 */
export function chatEvent(
  before: ChatSummary | null,
  after: ChatSummary | null,
  phase: ChatPhase,
): ChatEvent | null {
  if (after?.state === 'blocked')
    return before?.state === 'blocked' ? null : { kind: 'blocked', detail: after.detail };
  if (before?.state === 'working' && !after && phase === 'ready') return { kind: 'done' };
  return null;
}

/** Calls back with each event of one chat until the returned function is called. */
export function watchChatActivity(session: ChatSession, report: (event: ChatEvent) => void) {
  let last = chatSummary(session.snapshot());
  return session.subscribe(() => {
    const state = session.snapshot();
    const now = chatSummary(state);
    const event = chatEvent(last, now, state.phase);
    last = now;
    if (event) report(event);
  });
}

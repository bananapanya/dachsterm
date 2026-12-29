import type { ChatAttachment } from './chatAttachments';
import type { SendWay } from './chatPrefs';
import type { ChatPhase } from './chatState';

/** A message that waits for the running turn to end. `next` stopped the turn to be read next. */
export type QueuedMessage = {
  id: number;
  text: string;
  attachments: ChatAttachment[];
  next: boolean;
};
/** `held`: a turn was stopped or failed, so nothing goes until the user says so. */
export type ChatQueueState = { items: readonly QueuedMessage[]; held: boolean };

/** What the queue needs of its chat. */
export interface QueueChat {
  phase: () => ChatPhase;
  send: (text: string, attachments: ChatAttachment[]) => Promise<boolean>;
  /** Stops the running turn. */
  stop: () => Promise<void>;
}

/**
 * How long a finished turn is left alone before the next message goes. The chat can start again
 * right after a turn, when the server's log is full, and a message must not go to the old agent.
 */
export const settleMs = 60;

/**
 * Messages waiting for the turn to end (AC.14). They go one at a time, each after the turn before
 * it, in the order they were given. A turn the user stopped, or one that failed, holds the rest:
 * what comes next may no longer be wanted.
 */
export class ChatQueue {
  private state: ChatQueueState = { items: [], held: false };
  private readonly listeners = new Set<() => void>();
  private nextId = 1;
  private due?: ReturnType<typeof setTimeout>;
  private closed = false;

  constructor(private readonly chat: QueueChat) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.state;
  private set(items: readonly QueuedMessage[], held = this.state.held) {
    this.state = { items, held: held && items.length > 0 };
    this.listeners.forEach((listener) => listener());
  }

  /** Sends a message the way the user chose. The way matters only while a turn runs. */
  submit = async (text: string, attachments: ChatAttachment[], way: SendWay): Promise<boolean> => {
    if (this.chat.phase() !== 'working' || way === 'steer')
      return this.chat.send(text, attachments);
    if (!text.trim() && !attachments.length) return false;
    const message = { id: this.nextId++, text, attachments, next: way === 'interrupt' };
    const { items } = this.state;
    // Before the messages that only wait, after any that also stopped the turn.
    const at = message.next ? items.filter((m) => m.next).length : items.length;
    this.set([...items.slice(0, at), message, ...items.slice(at)], false);
    if (message.next) void this.chat.stop();
    return true;
  };

  /** Takes a message out, to be changed in the prompt box or dropped. */
  take = (id: number): QueuedMessage | null => {
    const message = this.state.items.find((m) => m.id === id);
    if (message) this.set(this.state.items.filter((m) => m !== message));
    return message ?? null;
  };

  /** Sends one message without waiting: it joins the running turn, or starts one. */
  sendNow = async (id: number) => {
    const phase = this.chat.phase();
    if (phase !== 'working' && phase !== 'ready') return;
    const message = this.take(id);
    if (message) await this.hand(message);
  };

  /** Lets held messages go again. */
  resume = () => {
    this.set(this.state.items, false);
    this.pump();
  };

  /** A turn is over. One that was stopped or failed holds what waits, except what stopped it. */
  turnOver(fine: boolean) {
    if (!fine && this.state.items.length && !this.state.items[0].next)
      this.set(this.state.items, true);
  }
  /** The agent is gone. A new one gets the messages only when the user says so. */
  hold() {
    if (this.state.items.length) this.set(this.state.items, true);
  }

  /** Sends the next message once the chat waits for one. Called whenever the chat changes. */
  pump = () => {
    if (this.due || !this.ready()) return;
    this.due = setTimeout(() => {
      this.due = undefined;
      const [message] = this.state.items;
      if (!message || !this.ready()) return;
      this.set(this.state.items.slice(1));
      void this.hand(message);
    }, settleMs);
  };
  private ready = () =>
    !this.closed &&
    !this.state.held &&
    this.state.items.length > 0 &&
    this.chat.phase() === 'ready';

  /** A message that could not be handed over goes back first in line, and nothing follows it. */
  private async hand(message: QueuedMessage) {
    if (!(await this.chat.send(message.text, message.attachments)) && !this.closed)
      this.set([{ ...message, next: false }, ...this.state.items], true);
  }

  /** The chat closed or moved to a window, which goes on with `restore`. */
  close() {
    this.closed = true;
    clearTimeout(this.due);
  }
  restore(given: ChatQueueState) {
    this.nextId = Math.max(0, ...given.items.map((m) => m.id)) + 1;
    this.set(given.items, given.held);
  }
}

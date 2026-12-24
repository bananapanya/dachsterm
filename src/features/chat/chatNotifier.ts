import { waitsForUser, type ChatState } from './chatState';

/** How long the pieces of a reply are gathered before it is drawn. About two screen frames. */
export const streamDrawMs = 33;

/** The same for a reply of `length` characters. Drawing one takes longer the longer it gets. */
export const drawDelay = (length: number) =>
  length < 8_000 ? streamDrawMs : length < 32_000 ? 100 : 200;

/**
 * Tells a chat's views that it changed. A reply arrives in pieces faster than anyone reads, and each
 * drawing parses its Markdown from the start, so `soon` tells of the pieces together. `now` tells at
 * once, of those pieces as well.
 */
export class ChatNotifier {
  private readonly listeners = new Set<() => void>();
  private due?: ReturnType<typeof setTimeout>;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  now() {
    clearTimeout(this.due);
    this.due = undefined;
    this.listeners.forEach((listener) => listener());
  }
  /**
   * Tells of one event. Opening a chat again reads back all of its steps at once, so they are
   * gathered too; whoever records its turns and questions hears of those one by one.
   */
  after(before: ChatState, state: ChatState) {
    if (state.phase !== before.phase || waitsForUser(state) !== waitsForUser(before))
      return this.now();
    const last = state.items.at(-1);
    this.soon(drawDelay(last?.kind === 'agent' ? last.text.length : 0));
  }
  soon(delay = streamDrawMs) {
    // A timer, not an animation frame: a hidden window has none, and its tab still shows the state.
    this.due ??= setTimeout(() => this.now(), delay);
  }
}

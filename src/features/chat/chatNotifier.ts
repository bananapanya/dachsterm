/** How long the pieces of a reply are gathered before it is drawn. About two screen frames. */
export const streamDrawMs = 33;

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
  soon() {
    // A timer, not an animation frame: a hidden window has none, and its tab still shows the state.
    this.due ??= setTimeout(() => this.now(), streamDrawMs);
  }
}

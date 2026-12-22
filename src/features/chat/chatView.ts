/**
 * What a chat's pane shows beside the conversation. It is kept with the chat, not the pane, so the
 * tab menu can open the find box and a pane drawn again finds things as it left them.
 */
export type ChatViewState = { find: boolean };

export class ChatView {
  private state: ChatViewState = { find: false };
  private readonly listeners = new Set<() => void>();
  /** What is typed in the prompt box and not sent. The box reads it once, when it is drawn. */
  draft = '';
  keepDraft(text: string) {
    this.draft = text;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.state;
  set(patch: Partial<ChatViewState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }
}

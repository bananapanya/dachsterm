import { call, errorText } from '../../lib/ipc';
import { withAnswered, withNotice, type ChatState } from './chatState';
import { approvalScope } from './chatText';

/** The chat that is asked: its approvals answered, its settings changed. */
export interface Asked {
  id: () => string;
  /** Whether the agent can be reached now. */
  live: () => boolean;
  state: () => ChatState;
  set: (next: ChatState) => void;
}

/** Answers to the agent's approvals (AC.5), and what the user allowed "for this chat". */
export class ChatAnswers {
  /** By `approvalScope`. */
  private trusted = new Set<string>();

  constructor(
    private readonly chat: Asked,
    trusted: string[] = [],
  ) {
    this.trust(trusted);
  }

  /** What a window the chat moves to goes on allowing. */
  list = () => [...this.trusted];
  trust(scopes: string[]) {
    for (const scope of scopes) this.trusted.add(scope);
  }
  /** Whether a request for `tool` on `summary` is one the user already allowed for this chat. */
  allows = (tool: string, summary: string) => this.trusted.has(approvalScope(tool, summary) ?? '');

  /**
   * Answers an approval: allow once, allow for this chat, refuse, or answer a question with
   * `answers` (question to chosen labels). `note` goes with a refusal, for the agent to read:
   * why not, or what to do instead.
   */
  answer = async (
    request: string,
    decision: 'allow' | 'chat' | 'deny',
    extra: { auto?: boolean; answers?: Record<string, string>; note?: string } = {},
  ) => {
    const { chat } = this;
    const item = chat.state().items.find((i) => i.kind === 'approval' && i.request === request);
    if (!chat.live() || item?.kind !== 'approval' || item.status !== 'pending') return;
    const scope = decision === 'chat' ? approvalScope(item.tool, item.summary) : null;
    if (scope) this.trusted.add(scope);
    const allow = decision !== 'deny';
    const note = allow ? '' : (extra.note?.trim() ?? '');
    const answer = extra.answers ? Object.values(extra.answers).join(' · ') : note;
    chat.set(
      withAnswered(chat.state(), request, allow ? 'allowed' : 'denied', {
        auto: extra.auto,
        answer,
      }),
    );
    try {
      const answers = extra.answers ?? null;
      await call('chat_answer', { id: chat.id(), request, allow, answers, note: note || null });
    } catch (e) {
      // The agent still waits for this answer, so the card comes back to be answered again.
      if (scope) this.trusted.delete(scope);
      const waiting = withAnswered(chat.state(), request, 'pending', { auto: false, answer: '' });
      chat.set(withNotice(waiting, 'error', errorText(e)));
    }
  };
}

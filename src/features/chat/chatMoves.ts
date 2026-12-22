import { tr } from '../../lib/i18n';
import type { Asked } from './chatAnswers';
import type { ChatProgram } from './chatPlaces';
import { rewindable, withNotice, withRewound, type ChatEvent, type ChatItem } from './chatState';

const named = (path: string) => path || tr('chat.chatWork.homeFolder');

/** What moving a chat needs of it besides its state. */
export interface Movable {
  closed: () => boolean;
  program: () => ChatProgram;
  /** The conversation began in this chat, so going back to its first message starts it anew. */
  fresh: () => boolean;
  folder: () => string;
  setFolder: (folder: string) => void;
  /** Ends the agent and starts one that continues `resume`. False if it could not start. */
  restart: (resume: string) => Promise<boolean>;
  /** Puts words in the prompt box. */
  draft: (text: string) => void;
  /** What is known of the folder no longer holds. */
  forget: () => void;
}

/**
 * Taking a chat elsewhere (AC.13): back to before one of its messages, or to another folder. Both
 * end the agent and start one that continues the conversation from where it should.
 */
export class ChatMoves {
  constructor(
    private readonly chat: Asked,
    private readonly it: Movable,
  ) {}

  /** A move the agent has not replied after yet: where the chat was, and its entries since. */
  private moved: { was: string; session: string; since: number } | null = null;

  /** Whether the conversation can go back to before `item`: only Claude can. */
  canRewind = (item: ChatItem) =>
    this.it.program() === 'claude' && rewindable(this.chat.state(), item, this.it.fresh());

  /**
   * Goes back to before message `id`: the agent forgets it and what followed, and its words wait
   * in the prompt box to be changed and sent again. Files the agent changed stay as they are.
   */
  rewind = async (id: number) => {
    const state = this.chat.state();
    const item = state.items.find((i) => i.id === id);
    const back = withRewound(state, id);
    if (this.it.closed() || !back || item?.kind !== 'user' || !this.canRewind(item)) return;
    this.chat.set(back);
    this.it.draft(item.text);
    await this.it.restart(back.session);
  };

  /**
   * Works on in another folder. Claude continues the conversation there; Codex, whose threads stay
   * where they began, starts a new one. Not during a turn, whose files are in the old folder. A
   * folder the agent cannot start in is left again for the one it was in, where the conversation
   * it had goes on. True when the chat moved.
   */
  moveTo = async (folder: string): Promise<boolean> => {
    const { chat, it } = this;
    const { phase, session, next } = chat.state();
    if (it.closed() || (phase !== 'ready' && phase !== 'ended')) return false;
    const was = it.folder();
    const resume = it.program() === 'claude' ? session : '';
    const moved = tr(resume ? 'chat.chatWork.movedContinuing' : 'chat.chatWork.movedAnew', {
      folder: named(folder),
    });
    this.moved = null;
    if (await this.go(folder, resume, moved)) {
      if (resume) this.moved = { was, session, since: next };
      return true;
    }
    if (!it.closed())
      await this.go(was, session, tr('chat.chatWork.stayedIn', { folder: named(was) }));
    return false;
  };

  /** Starts the agent in folder `to`, continuing `resume`, and says `text` in the conversation. */
  private go(to: string, resume: string, text: string) {
    const { chat, it } = this;
    it.setFolder(to);
    // A new conversation has none of the old one's places to go back to.
    const place = resume ? {} : { mark: '', rewound: false };
    chat.set(withNotice({ ...chat.state(), ...place, cwd: '', session: resume }, 'info', text));
    it.forget();
    return it.restart(resume);
  }

  /**
   * What the agent says after a move. An older agent program finds a conversation only in the
   * folder it began in (measured: claude 2.1.16; 2.1.354 continues anywhere) and ends at the
   * first message. The chat then goes back to that folder, where the conversation goes on, and
   * the message waits in the prompt box to be sent again.
   */
  saw = (event: ChatEvent) => {
    const { moved, chat, it } = this;
    if (!moved) return;
    const replied = ['text', 'textDelta', 'mark', 'toolStarted'].includes(event.kind);
    if (replied || (event.kind === 'turnFinished' && event.ok)) this.moved = null;
    if (event.kind !== 'ended') return;
    this.moved = null;
    if (it.closed()) return;
    const unanswered = chat
      .state()
      .items.filter((item) => item.kind === 'user' && item.id >= moved.since)
      .at(-1);
    if (unanswered?.kind === 'user') it.draft(unanswered.text);
    const text = tr('chat.chatWork.cannotContinueThere', { folder: named(moved.was) });
    void this.go(moved.was, moved.session, text);
  };
}

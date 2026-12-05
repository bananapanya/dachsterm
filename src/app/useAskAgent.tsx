import { useState } from 'react';
import { defaultChoice, Dialog } from '../components/Dialog';
import { ChatOpenDialog } from '../features/chat/ChatOpenDialog';
import type { ChatProgram } from '../features/chat/chatPlaces';
import { chatName, type ChatPlace } from '../features/chat/chatPlace';
import type { ChatSession } from '../features/chat/chatSession';
import type { HandoffOf } from '../lib/handoff';
import { tr } from '../lib/i18n';
import { UserError, type Profile } from '../lib/ipc';
import { folderProblem } from '../lib/shell';
import { chatGone } from './useHandoffRouter';
import './askAgent.css';

type Ask = HandoffOf<'askAgent'>;
type Chat = { id: string; session: ChatSession };
/** Where a new chat opens. `profile` is null for this PC. */
export type NewChat = { profile: Profile | null; folder: string; program: ChatProgram };
type Asking = { ask: Ask; profile: Profile | null; step: 'choose' | 'new' };

/** Whether a chat is in the place a draft is meant for: the same saved session, or this PC. */
export const inPlace = (place: ChatPlace, wanted: Ask['place']) =>
  wanted.kind === 'local'
    ? place.kind === 'local'
    : place.kind === 'ssh' && place.profile.id === wanted.profileId;

/**
 * Takes a draft for an agent chat (IX.5). With chats of that place open the user picks one of them
 * or a new chat; otherwise the new chat dialog asks for the agent and folder. The draft goes in the
 * prompt box, and the user sends it.
 */
export function useAskAgent({
  chats,
  profiles,
  program,
  open,
  show,
}: {
  chats: readonly Chat[];
  profiles: readonly Profile[];
  /** The agent picked last in the title bar's chat entry. */
  program: ChatProgram;
  open: (chat: NewChat) => ChatSession;
  show: (chat: Chat) => void;
}) {
  const [asking, setAsking] = useState<Asking | null>(null);
  // A chat that has ended takes no message any more.
  const there = (ask: Ask) =>
    chats.filter(
      (c) => inPlace(c.session.place, ask.place) && c.session.snapshot().phase !== 'ended',
    );
  /**
   * Throws `UserError` when the session the draft is for was deleted. With an agent session, the
   * chat running it gets the draft at once; false when no open chat runs it.
   */
  const ask = (handoff: Ask) => {
    const { place } = handoff;
    const profile = place.kind === 'ssh' ? profiles.find((p) => p.id === place.profileId) : null;
    if (profile === undefined) throw new UserError(chatGone());
    if (handoff.session) {
      const chat = there(handoff).find((c) => c.session.snapshot().session === handoff.session);
      if (!chat) return false;
      show(chat);
      chat.session.drafts.offer(handoff.draft.text);
      return true;
    }
    setAsking({ ask: handoff, profile, step: there(handoff).length ? 'choose' : 'new' });
    return true;
  };
  const close = () => setAsking(null);
  if (!asking) return { ask, dialog: null };

  const { ask: handoff, profile } = asking;
  const { text, title } = handoff.draft;
  if (asking.step === 'new') {
    const folder = handoff.folder ?? '';
    return {
      ask,
      dialog: (
        <ChatOpenDialog
          profile={profile}
          folder={profile && folderProblem(folder) ? '' : folder}
          program={program}
          open={(chosen, agent) => {
            close();
            open({ profile, folder: chosen, program: agent }).drafts.offer(text);
          }}
          close={close}
        />
      ),
    };
  }
  const into = (chat: Chat) => {
    close();
    show(chat);
    chat.session.drafts.offer(text);
  };
  return {
    ask,
    dialog: (
      <Dialog title={tr('app.useAskAgent.title')} description={title} size="small" close={close}>
        <p className="ask-agent-note">
          {tr('app.useAskAgent.note', {
            place: profile ? profile.name : tr('app.useAskAgent.thisPc'),
          })}
        </p>
        <ul className="ask-agent-chats" aria-label={tr('app.useAskAgent.chats')}>
          {there(handoff).map((chat, i) => (
            <li key={chat.id}>
              <button
                type="button"
                ref={i === 0 ? defaultChoice : undefined}
                onClick={() => into(chat)}
              >
                <strong>{chatName(chat.session)}</strong>
                <span>{chat.session.folder || tr('app.chatLauncher.defaultFolder')}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="form-actions">
          <button type="button" onClick={close}>
            {tr('common.cancel')}
          </button>
          <button type="button" onClick={() => setAsking({ ...asking, step: 'new' })}>
            {tr('app.useAskAgent.newChat')}
          </button>
        </div>
      </Dialog>
    ),
  };
}

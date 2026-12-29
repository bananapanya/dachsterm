import { useSyncExternalStore } from 'react';
import type { ChatTabActions } from '../features/chat/ChatComposer';
import { ChatPane } from '../features/chat/ChatPane';
import type { ChatSession } from '../features/chat/chatSession';
import { AgentSignCard } from '../features/terminal/AgentSignCard';
import { GitCredentialCard } from '../features/terminal/GitCredentialCard';
import type { LoginLink } from '../lib/loginLink';
import { currentSign } from '../lib/signRequests';

/**
 * A key signature or Git credential the chat's own login forwards (AC.11), on the cards a terminal
 * shows. A chat on a terminal's connection has none: that terminal's tab asks, as before.
 */
function ChatSignCard({ link }: { link: LoginLink }) {
  const { id } = useSyncExternalStore(link.subscribe, link.snapshot);
  const items = useSyncExternalStore(link.signs.subscribe, link.signs.snapshot);
  const sign = id ? currentSign(items, id) : null;
  if (!sign) return null;
  return (
    <div className="chat-cards">
      {sign.type === 'gitCredential' ? (
        <GitCredentialCard
          key={sign.request}
          request={sign}
          answer={(answer) => link.signs.answerCredential(sign, answer)}
        />
      ) : (
        <AgentSignCard
          key={sign.request}
          request={sign}
          answer={(answer) => link.signs.answer(sign, answer)}
        />
      )}
    </div>
  );
}

/** A chat as a tab or a window shows it, with the requests of its own login. */
export function ChatCell(props: { session: ChatSession; tab?: ChatTabActions; visible?: boolean }) {
  return <ChatPane {...props} cards={<ChatSignCard link={props.session.link} />} />;
}

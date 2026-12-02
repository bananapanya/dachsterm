import { tr } from '../../lib/i18n';
import type { ChatState } from './chatState';

/**
 * What a chat tab reports to its tab and the agent list (AC.4), in the words a terminal tab uses
 * for a program's state. Only states that ask something of the user, or show work under way, are
 * reported; a chat sitting ready reports nothing, like an idle terminal.
 */
export type ChatSummary = {
  state: 'blocked' | 'working';
  kind?: 'permission' | 'question';
  /** Plain text for the tooltip. */
  detail: string;
};

export function chatSummary(state: ChatState): ChatSummary | null {
  if (state.phase === 'ended') return null;
  // The agent's git or ssh waits on the card while the request lasts; the backend ends it then.
  if (state.signing && state.phase !== 'disconnected') {
    const detail =
      state.signing === 'agentSign'
        ? tr('chat.chatStatus.keySignature')
        : tr('chat.chatStatus.gitCredential');
    return { state: 'blocked', kind: 'permission', detail };
  }
  // The first card asked is the one the agent waits on; the others come after it.
  const asked = state.items.find((item) => item.kind === 'approval' && item.status === 'pending');
  if (asked?.kind === 'approval') {
    const question = asked.questions.length > 0;
    const what = question ? asked.questions[0].question : `${asked.tool} ${asked.summary}`;
    const away =
      state.phase === 'disconnected'
        ? tr('chat.chatStatus.connectionLostReconnectingToRespond')
        : '';
    return {
      state: 'blocked',
      kind: question ? 'question' : 'permission',
      detail: `${what.trim()}${away}`,
    };
  }
  if (state.phase === 'working') return { state: 'working', detail: '' };
  return null;
}

import { call, errorText } from '../../lib/ipc';
import type { Asked } from './chatAnswers';
import { readablePath, withAttachments, type ChatAttachment } from './chatAttachments';
import { canSend, withNotice, withSent } from './chatState';

/**
 * Hands a message to the agent, its attachments uploaded first where the agent runs on a server.
 * False when it could not be handed over; the reason is in the conversation.
 */
export async function sendMessage(
  chat: Asked,
  /** Where the agent reads attachments: over the connection it is reached through, if any. */
  reach: { remote: boolean; connection: () => string | null },
  text: string,
  attachments: ChatAttachment[],
): Promise<boolean> {
  const id = chat.id();
  if (!chat.live() || !canSend(chat.state()) || (!text.trim() && !attachments.length)) return false;
  const before = chat.state().phase;
  const names = attachments.map((a) => a.name);
  const pictures = attachments.flatMap((a) => a.picture ?? []);
  chat.set(withSent(chat.state(), text, names, undefined, pictures));
  try {
    const paths: string[] = [];
    for (const attachment of attachments)
      paths.push(await readablePath(attachment, reach.remote, reach.connection()));
    await call('chat_send', { id, text: withAttachments(text, paths) });
    return true;
  } catch (e) {
    // Back to waiting for a message only if this one began the turn and nothing else has moved
    // the chat on since: a connection lost while sending stays lost, to be connected again.
    const idle = before !== 'working' && chat.state().phase === 'working';
    const undone = idle ? { phase: before, turnSince: null } : {};
    chat.set(withNotice({ ...chat.state(), ...undone }, 'error', errorText(e)));
    return false;
  }
}

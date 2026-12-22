import { tr } from '../../lib/i18n';
import { sizeText, type ChatAttachment } from './chatAttachments';

/** What waits in the prompt box to go with the next message, and why one could not be added. */
export function ChatAttached({
  attachments,
  error,
  remove,
}: {
  attachments: ChatAttachment[];
  error: string;
  remove: (attachment: ChatAttachment) => void;
}) {
  if (!attachments.length && !error) return null;
  return (
    <ul className="chat-attachments" aria-label={tr('chat.chatComposer.attach')}>
      {attachments.map((a) => (
        <li key={a.id}>
          {a.picture && <img className="chat-attachment-picture" src={a.picture} alt="" />}
          <span className="chat-attachment-name">{a.name}</span>
          <span className="chat-detail">{sizeText(a.size)}</span>
          <button
            type="button"
            className="chat-icon"
            aria-label={tr('chat.chatComposer.removeAttachment', { name: a.name })}
            onClick={() => remove(a)}
          >
            ×
          </button>
        </li>
      ))}
      {error && (
        <li className="chat-attach-error" role="alert">
          {error}
        </li>
      )}
    </ul>
  );
}

/** How full the context window is, as a ring. */
export function ContextRing({ percentage }: { percentage: number }) {
  const circumference = 2 * Math.PI * 6;
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="chat-ring">
      <circle cx="8" cy="8" r="6" />
      <circle
        cx="8"
        cy="8"
        r="6"
        className="used"
        strokeDasharray={`${(circumference * percentage) / 100} ${circumference}`}
      />
    </svg>
  );
}

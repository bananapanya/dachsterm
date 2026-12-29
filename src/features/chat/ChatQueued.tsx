import { tr } from '../../lib/i18n';
import { useSyncExternalStore } from 'react';
import { Icon, type IconName } from '../../components/Icon';
import type { ChatQueue, QueuedMessage } from './chatQueue';
import type { ChatPhase } from './chatState';

/**
 * The messages waiting for the turn to end (AC.14), over the prompt box: each can be changed, sent
 * at once or dropped. After a turn that was stopped or failed they wait for a word to go on.
 */
export function ChatQueued({
  queue,
  phase,
  edit,
}: {
  queue: ChatQueue;
  phase: ChatPhase;
  /** Puts a message back in the prompt box. */
  edit: (message: QueuedMessage) => void;
}) {
  const { items, held } = useSyncExternalStore(queue.subscribe, queue.snapshot);
  if (!items.length) return null;
  const reached = phase === 'ready' || phase === 'working';
  const act = (name: string, icon: IconName, run: () => void, disabled = false) => (
    <button
      type="button"
      className="chat-icon"
      aria-label={name}
      title={name}
      disabled={disabled}
      onClick={run}
    >
      <Icon name={icon} size={13} />
    </button>
  );
  return (
    <section className="chat-queued" aria-label={tr('chat.chatQueue.waiting')}>
      <div className="chat-queued-head">
        <b>{tr('chat.chatQueue.waitingCount', { count: items.length })}</b>
        <span role="status">
          {held ? tr('chat.chatQueue.held') : tr('chat.chatQueue.goesAfterTheTurn')}
        </span>
        {held && (
          <button type="button" disabled={!reached} onClick={queue.resume}>
            {tr('chat.chatQueue.goOn')}
          </button>
        )}
      </div>
      <ol>
        {items.map((message) => {
          const { id, text, attachments } = message;
          const files = attachments.map((a) => a.name).join(', ');
          return (
            <li key={id}>
              <span title={text || files}>{[text, files].filter(Boolean).join(' · ')}</span>
              {act(tr('chat.chatQueue.edit'), 'edit', () => {
                const taken = queue.take(id);
                if (taken) edit(taken);
              })}
              {act(tr('chat.chatQueue.sendNow'), 'up', () => void queue.sendNow(id), !reached)}
              {act(tr('chat.chatQueue.drop'), 'close', () => void queue.take(id))}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

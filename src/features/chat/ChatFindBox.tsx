import { tr } from '../../lib/i18n';
import { useEffect, useRef } from 'react';
import { modKey } from '../../lib/platform';

/**
 * The find box over a conversation, opened with Ctrl/Cmd+F or from the tab menu. It looks through
 * the whole conversation, the part not drawn and folded tool output included, and shows one entry
 * at a time from the newest.
 */
export function ChatFindBox({
  query,
  setQuery,
  at,
  total,
  step,
  close,
}: {
  query: string;
  setQuery: (query: string) => void;
  /** Which match is shown, counted from the oldest; zero when there is none. */
  at: number;
  total: number;
  /** Goes to the next match down, or the one before with `back`. */
  step: (back: boolean) => void;
  close: () => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.focus(), []);
  const none = !!query.trim() && total === 0;
  return (
    <div className="chat-find" role="search" aria-label={tr('chat.chatFind.findInConversation')}>
      <input
        ref={box}
        aria-label={tr('chat.chatFind.findInConversation')}
        placeholder={tr('chat.chatFind.findInConversation')}
        title={modKey('F')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          // Enter confirms a syllable being composed; it is not a step then.
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            step(e.shiftKey);
          }
          if (e.key === 'Escape') {
            e.stopPropagation();
            close();
          }
        }}
      />
      <span className={`chat-find-count${none ? ' none' : ''}`} role="status">
        {none
          ? tr('chat.chatFind.noResults')
          : total
            ? tr('chat.chatFind.position', { at, total })
            : ''}
      </span>
      <button
        type="button"
        disabled={!total}
        title={tr('chat.chatFind.previousShiftEnter')}
        aria-label={tr('chat.chatFind.previous')}
        onClick={() => step(true)}
      >
        ↑
      </button>
      <button
        type="button"
        disabled={!total}
        title={tr('chat.chatFind.nextEnter')}
        aria-label={tr('chat.chatFind.next')}
        onClick={() => step(false)}
      >
        ↓
      </button>
      <button
        type="button"
        title={tr('chat.chatFind.closeEsc')}
        aria-label={tr('chat.chatFind.close')}
        onClick={close}
      >
        ×
      </button>
    </div>
  );
}

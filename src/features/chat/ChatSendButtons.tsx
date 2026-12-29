import { tr } from '../../lib/i18n';
import { modKey } from '../../lib/platform';
import { Icon } from '../../components/Icon';
import { otherWay, useChatPrefs, wayOptions, type ChatPrefs, type SendWay } from './chatPrefs';
import { Popover } from './ChatPanels';

/** The key that sends in a way during a turn. Empty for one that only the list has. */
export function wayKey(way: SendWay, { whileWorking, sendKey }: ChatPrefs) {
  if (way === whileWorking) return sendKey === 'enter' ? 'Enter' : modKey('Enter');
  return sendKey === 'enter' && way === otherWay(whileWorking) ? modKey('Enter') : '';
}

/**
 * The end of the prompt's row: stops the turn with nothing typed, else sends. While a turn runs, a
 * second button opens the ways a message can be sent then (AC.14).
 */
export function SendButtons({
  working,
  stopping,
  empty,
  can,
  choosing,
  choose,
  stop,
}: {
  working: boolean;
  stopping: boolean;
  /** Nothing is typed or attached. */
  empty: boolean;
  can: boolean;
  /** The list of ways is open. */
  choosing: boolean;
  choose: () => void;
  stop: () => void;
}) {
  const prefs = useChatPrefs();
  if (working && empty)
    return (
      <button
        type="button"
        className="primary chat-send"
        aria-label={tr('chat.chatComposer.stopTask')}
        title={tr('chat.chatComposer.stopTask')}
        disabled={stopping}
        onClick={stop}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="4" y="4" width="8" height="8" rx="1" />
        </svg>
      </button>
    );
  const way = wayOptions().find((o) => o.value === prefs.whileWorking)!;
  return (
    <>
      {working && (
        <button
          type="button"
          className="chat-chip"
          aria-label={tr('chat.chatQueue.howToSend', { way: way.label })}
          aria-expanded={choosing}
          onClick={choose}
        >
          {way.label}
          <span className="chat-way-chevron">
            <Icon name="chevron" size={10} />
          </span>
        </button>
      )}
      <button
        type="submit"
        className="primary chat-send"
        aria-label={tr('chat.chatComposer.send')}
        title={tr('chat.chatQueue.sendWith', { key: wayKey(prefs.whileWorking, prefs) })}
        disabled={!can || empty}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" />
        </svg>
      </button>
    </>
  );
}

/** The ways to send this one message during a turn. The usual way is set in the view settings. */
export function SendPanel({ send, close }: { send: (way: SendWay) => void; close: () => void }) {
  const prefs = useChatPrefs();
  return (
    <Popover label={tr('chat.chatQueue.sendThisMessage')} close={close}>
      {wayOptions().map((o) => (
        <button
          key={o.value}
          type="button"
          className={o.value === prefs.whileWorking ? 'on' : undefined}
          onClick={() => {
            close();
            send(o.value);
          }}
        >
          <b>{o.label}</b>
          <span className="chat-detail">{o.detail}</span>
          <span className="chat-hint chat-way-key">{wayKey(o.value, prefs)}</span>
        </button>
      ))}
    </Popover>
  );
}

import { tr } from '../../lib/i18n';
import { modKey } from '../../lib/platform';
import { requestSettings } from '../../lib/settingsRequest';
import {
  detailOptions,
  saveChatPrefs,
  styleDetail,
  styleLabel,
  useChatPrefs,
  wayOptions,
  widthOptions,
  type PrefOption,
  type SendKey,
} from './chatPrefs';
import { Popover } from './ChatPanels';
import type { ChatSession } from './chatSession';
import type { ChatState } from './chatState';

/** One setting as a row of buttons, with what the chosen one does said under them. */
function Choices<T extends string>({
  label,
  options,
  value,
  disabled,
  set,
}: {
  label: string;
  options: PrefOption<T>[];
  value: T;
  disabled?: boolean;
  set: (value: T) => void;
}) {
  const detail = options.find((o) => o.value === value)?.detail;
  return (
    <div className="chat-view-setting" role="group" aria-label={label}>
      <span>{label}</span>
      <div>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === value}
            title={o.detail || undefined}
            disabled={disabled}
            onClick={() => set(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
      {detail && <p>{detail}</p>}
    </div>
  );
}

const keyOptions = (): PrefOption<SendKey>[] => [
  { value: 'enter', label: 'Enter', detail: '' },
  { value: 'mod', label: modKey('Enter'), detail: '' },
];

/**
 * How the conversation looks, how the agent writes and how messages are sent (AC.14). The output
 * style is this chat's; the rest are the app's and change every open chat.
 */
export function ViewPanel({
  session,
  chat,
  close,
  settings,
}: {
  session: ChatSession;
  chat: ChatState;
  close: () => void;
  /** The window has the app's settings; a chat in a window of its own does not. */
  settings: boolean;
}) {
  const prefs = useChatPrefs();
  const { styles } = chat.offers;
  const reached = chat.phase === 'ready' || chat.phase === 'working';
  return (
    <Popover label={tr('chat.chatPrefs.title')} close={close}>
      <Choices
        label={tr('chat.chatPrefs.detail')}
        options={detailOptions()}
        value={prefs.detail}
        set={(detail) => saveChatPrefs({ detail })}
      />
      {styles.length > 0 && (
        <Choices
          label={tr('chat.chatPrefs.style')}
          options={styles.map((s) => ({ value: s, label: styleLabel(s), detail: styleDetail(s) }))}
          value={chat.style}
          disabled={!reached}
          set={(style) => void session.setStyle(style)}
        />
      )}
      <Choices
        label={tr('chat.chatPrefs.width')}
        options={widthOptions()}
        value={prefs.width}
        set={(width) => saveChatPrefs({ width })}
      />
      <Choices
        label={tr('chat.chatPrefs.whileWorking')}
        options={wayOptions()}
        value={prefs.whileWorking}
        set={(whileWorking) => saveChatPrefs({ whileWorking })}
      />
      <Choices
        label={tr('chat.chatPrefs.sendKey')}
        options={keyOptions()}
        value={prefs.sendKey}
        set={(sendKey) => saveChatPrefs({ sendKey })}
      />
      {settings && (
        <button
          type="button"
          onClick={() => {
            close();
            requestSettings({ section: 'agents' });
          }}
        >
          <b>{tr('chat.chatPrefs.newChatDefaults')}</b>
        </button>
      )}
    </Popover>
  );
}

import { tr } from '../../lib/i18n';
import { storedValue } from '../../lib/storedValue';

/**
 * How every chat on this PC looks and takes messages (AC.14). These are the app's own settings,
 * the same for each agent, and apply to open chats at once.
 */
export const chatWidths = ['narrow', 'wide', 'full'] as const;
export type ChatWidth = (typeof chatWidths)[number];
/** `compact` folds the agent's steps into one line; `verbose` shows what each step did. */
export const chatDetails = ['compact', 'normal', 'verbose'] as const;
export type ChatDetail = (typeof chatDetails)[number];
/** What a message sent during a turn does: joins the turn, waits for its end, or stops it. */
export const sendWays = ['steer', 'queue', 'interrupt'] as const;
export type SendWay = (typeof sendWays)[number];
/** `mod` sends with Ctrl or Command and Enter, and Enter alone is a new line. */
export const sendKeys = ['enter', 'mod'] as const;
export type SendKey = (typeof sendKeys)[number];
export type ChatPrefs = {
  width: ChatWidth;
  detail: ChatDetail;
  whileWorking: SendWay;
  sendKey: SendKey;
};

export const chatPrefsKey = 'dachsterm.chatView';
export const defaultPrefs: ChatPrefs = {
  width: 'full',
  detail: 'normal',
  whileWorking: 'steer',
  sendKey: 'enter',
};

const oneOf = <T extends string>(all: readonly T[], value: unknown, otherwise: T): T =>
  all.includes(value as T) ? (value as T) : otherwise;

/** Reads what was saved; each setting that does not check out falls back by itself. */
export function readPrefs(): ChatPrefs {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(chatPrefsKey) ?? 'null');
    if (!saved || typeof saved !== 'object') return defaultPrefs;
    const { width, detail, whileWorking, sendKey } = saved as Record<string, unknown>;
    return {
      width: oneOf(chatWidths, width, defaultPrefs.width),
      detail: oneOf(chatDetails, detail, defaultPrefs.detail),
      whileWorking: oneOf(sendWays, whileWorking, defaultPrefs.whileWorking),
      sendKey: oneOf(sendKeys, sendKey, defaultPrefs.sendKey),
    };
  } catch {
    // Blocked storage or a damaged value: chats look and send as they do at first.
    return defaultPrefs;
  }
}

const prefs = storedValue(chatPrefsKey, readPrefs);
export const chatPrefs = prefs.get;
export const useChatPrefs = prefs.use;
export const saveChatPrefs = (patch: Partial<ChatPrefs>) => prefs.set({ ...prefs.get(), ...patch });

/** The way Ctrl/Cmd+Enter sends during a turn: waiting, or joining when waiting is the usual way. */
export const otherWay = (way: SendWay): SendWay => (way === 'queue' ? 'steer' : 'queue');

/** One choice of a setting: its name and, where the name does not say it all, what it does. */
export type PrefOption<T extends string> = { value: T; label: string; detail: string };

export const widthOptions = (): PrefOption<ChatWidth>[] => [
  { value: 'narrow', label: tr('chat.chatPrefs.widthNarrow'), detail: '' },
  { value: 'wide', label: tr('chat.chatPrefs.widthWide'), detail: '' },
  { value: 'full', label: tr('chat.chatPrefs.widthFull'), detail: '' },
];
export const detailOptions = (): PrefOption<ChatDetail>[] => [
  {
    value: 'compact',
    label: tr('chat.chatPrefs.detailCompact'),
    detail: tr('chat.chatPrefs.detailCompactHelp'),
  },
  {
    value: 'normal',
    label: tr('chat.chatPrefs.detailNormal'),
    detail: tr('chat.chatPrefs.detailNormalHelp'),
  },
  {
    value: 'verbose',
    label: tr('chat.chatPrefs.detailVerbose'),
    detail: tr('chat.chatPrefs.detailVerboseHelp'),
  },
];
export const wayOptions = (): PrefOption<SendWay>[] => [
  {
    value: 'steer',
    label: tr('chat.chatPrefs.waySteer'),
    detail: tr('chat.chatPrefs.waySteerHelp'),
  },
  {
    value: 'queue',
    label: tr('chat.chatPrefs.wayQueue'),
    detail: tr('chat.chatPrefs.wayQueueHelp'),
  },
  {
    value: 'interrupt',
    label: tr('chat.chatPrefs.wayInterrupt'),
    detail: tr('chat.chatPrefs.wayInterruptHelp'),
  },
];

/** An output style as a menu names it. The agent's own names stay as they are. */
export const styleLabel = (style: string) =>
  style === 'default' ? tr('chat.chatPrefs.styleDefault') : style;

/** What one of the agent's own styles does. Empty for a style of the user's or the project's. */
export function styleDetail(style: string) {
  switch (style) {
    case 'default':
      return tr('chat.chatPrefs.styleDefaultHelp');
    case 'Concise':
      return tr('chat.chatPrefs.styleConciseHelp');
    case 'Explanatory':
      return tr('chat.chatPrefs.styleExplanatoryHelp');
    case 'Learning':
      return tr('chat.chatPrefs.styleLearningHelp');
    case 'Proactive':
      return tr('chat.chatPrefs.styleProactiveHelp');
    default:
      return '';
  }
}

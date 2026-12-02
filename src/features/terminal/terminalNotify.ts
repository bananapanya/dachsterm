import { tr } from '../../lib/i18n';
import type { Terminal } from '@xterm/xterm';
import { reportActivity, type ActivityLevel } from '../../lib/activity';
import { sessionTab } from '../../lib/handoff';
import { appNotificationLimiter } from '../../lib/notifications';
import { terminalPreferences } from './preferences';

export type AttentionReason = 'blocked' | 'done' | 'error' | 'bell' | 'message' | 'command';

const reasonLabels: Record<AttentionReason, string> = {
  get blocked() {
    return tr('terminal.terminalNotify.inputWaiting');
  },
  get done() {
    return tr('terminal.terminalNotify.completed');
  },
  get error() {
    return tr('terminal.terminalNotify.error');
  },
  get bell() {
    return tr('terminal.terminalNotify.alert');
  },
  get message() {
    return tr('terminal.terminalNotify.alert');
  },
  get command() {
    return tr('terminal.terminalNotify.commandComplete');
  },
};
const reasonLevels: Record<AttentionReason, ActivityLevel> = {
  blocked: 'attention',
  done: 'info',
  error: 'error',
  bell: 'info',
  message: 'info',
  command: 'info',
};
/** The title always comes from the app, so a server cannot pose as another tab. */
export const notificationTitle = (session: string, reason: AttentionReason) =>
  `${session} — ${reasonLabels[reason]}`;

/** OSC 9 messages. Numbered forms such as `4;` progress are other protocols, not messages. */
export function osc9Message(value: string) {
  return !value || /^\d+(;|$)/.test(value) ? null : value;
}

/** OSC 777 `notify;title;body`. */
export function osc777Message(value: string) {
  const match = /^notify;([^;]*);?(.*)$/s.exec(value);
  return match ? [match[1], match[2]].filter(Boolean).join(' · ') : null;
}

type NotifierHost = {
  terminal: Terminal;
  sessionName: () => string;
  tabId: string;
  connectionId: () => string;
  replaying: () => boolean;
  notice: (message: string) => void;
};

export function programNotifier(host: NotifierHost, limiter = appNotificationLimiter) {
  return (reason: AttentionReason, detail = '') => {
    const preferences = terminalPreferences();
    const enabled =
      reason === 'bell'
        ? preferences.bellNotifications
        : reason === 'command'
          ? preferences.longCommandNotify > 0
          : preferences.osNotifications;
    if (!enabled || host.replaying()) return;
    reportActivity(
      {
        source: 'terminal',
        level: reasonLevels[reason],
        title: notificationTitle(host.sessionName(), reason),
        body: detail,
        open: sessionTab(host.tabId, host.connectionId()),
      },
      {
        owner: host,
        // The user is already looking at this pane.
        seen: document.hasFocus() && document.activeElement === host.terminal.textarea,
        os: true,
        fail: host.notice,
        limiter,
      },
    );
  };
}

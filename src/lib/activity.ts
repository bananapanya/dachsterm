import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { Handoff } from './handoff';
import { call, desktop, errorText } from './ipc';
import {
  appNotificationLimiter,
  notificationBody,
  type NotificationLimiter,
} from './notifications';
import { detachedWindowLabel, mainWindowLabel } from './windowLabel';

/**
 * The activity list (IX.3): what happened while the user looked elsewhere, kept in the main
 * window's memory only. Nothing is written to disk, so server output never stays in app data.
 */
export const activitySources = [
  'terminal',
  'highlight',
  'kube',
  'chat',
  'transfer',
  'tunnel',
  'update',
  /** The agents' usage limits (AW.8). */
  'agent',
] as const;
export type ActivitySource = (typeof activitySources)[number];
export const activityLevels = ['info', 'attention', 'error'] as const;
export type ActivityLevel = (typeof activityLevels)[number];

export type ActivityEntry = {
  id: number;
  /** Milliseconds since the epoch. */
  at: number;
  source: ActivitySource;
  level: ActivityLevel;
  /** Made by the app, so a server cannot pose as another tab. */
  title: string;
  /** A program's or a server's words, cleaned like a notification body. */
  body: string;
  /** Where choosing the entry goes. */
  open?: Handoff;
  read: boolean;
};

export type NewActivity = Pick<ActivityEntry, 'source' | 'level' | 'title' | 'body' | 'open'>;

export const activityLimit = 200;
const titleLimit = 200;
/** The same event again this soon, such as a bell rung over and over, updates the last entry. */
const repeatMs = 5000;

export class ActivityLog {
  private entries: readonly ActivityEntry[] = [];
  private nextId = 1;
  private listeners = new Set<() => void>();

  /** Newest first. `read` is true when the user was looking at where it happened. */
  add(entry: NewActivity, read: boolean, now = Date.now()) {
    const title = entry.title.slice(0, titleLimit);
    const body = notificationBody(entry.body);
    const [last, ...rest] = this.entries;
    if (
      last &&
      now - last.at < repeatMs &&
      last.source === entry.source &&
      last.title === title &&
      last.body === body
    ) {
      this.set([{ ...last, at: now, read: last.read && read }, ...rest]);
      return;
    }
    const added: ActivityEntry = { ...entry, title, body, id: this.nextId++, at: now, read };
    this.set([added, ...this.entries].slice(0, activityLimit));
  }
  markRead(id: number) {
    if (this.entries.some((e) => e.id === id && !e.read))
      this.set(this.entries.map((e) => (e.id === id ? { ...e, read: true } : e)));
  }
  markAllRead() {
    if (this.entries.some((e) => !e.read))
      this.set(this.entries.map((e) => (e.read ? e : { ...e, read: true })));
  }
  clear() {
    if (this.entries.length) this.set([]);
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.entries;
  private set(next: readonly ActivityEntry[]) {
    this.entries = next;
    this.listeners.forEach((listener) => listener());
  }
}

export const unreadCount = (entries: readonly ActivityEntry[]) =>
  entries.filter((e) => !e.read).length;

/** The main window's list. Other windows send their entries to it. */
export const activityLog = new ActivityLog();

/** An independent window's entry, as it reaches the main window. */
export const activityEvent = 'activity';
type ActivityMessage = { window: string; entry: NewActivity; read: boolean };

const currentLabel = () => (desktop ? getCurrentWindow().label : mainWindowLabel);

/**
 * Puts an event in the list, or sends it to the main window from an independent one. There the
 * entry points to the window, since the main window cannot show the tab it came from.
 */
export function recordActivity(entry: NewActivity, read: boolean) {
  const label = currentLabel();
  if (label === mainWindowLabel) return activityLog.add(entry, read);
  const message: ActivityMessage = { window: label, entry: { ...entry, open: undefined }, read };
  // Only the main window's list misses the entry; the tab still shows the event itself.
  emitTo(mainWindowLabel, activityEvent, message).catch(() => {});
}

/** Shows an OS notification within the app's rate limit. False when the limit held it back. */
export function showNotification(
  owner: object,
  message: { title: string; body: string },
  fail?: (message: string) => void,
  limiter: NotificationLimiter = appNotificationLimiter,
) {
  if (!limiter.allow(owner, Date.now())) return false;
  void call('notification_show', {
    title: message.title,
    body: notificationBody(message.body),
  }).catch((e: unknown) => fail?.(errorText(e)));
  return true;
}

export type ReportOptions = {
  /** Whose events the per-source rate limit groups together, such as a tab. */
  owner: object;
  /** The user is looking at where it happened: the entry is read and no OS notification shows. */
  seen: boolean;
  /** The setting that allows an OS notification for this event. */
  os: boolean;
  fail?: (message: string) => void;
  limiter?: NotificationLimiter;
};

/** The one way an event reaches the user outside its own tab: the list and the OS. */
export function reportActivity(entry: NewActivity, options: ReportOptions) {
  recordActivity(entry, options.seen);
  if (options.os && !options.seen)
    showNotification(options.owner, entry, options.fail, options.limiter);
}

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  list.includes(value as T);

/** Checks an event payload before it becomes an entry. Any page in the app could emit it. */
export function parseActivityMessage(payload: unknown): ActivityMessage | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const { window, entry, read } = payload as Record<string, unknown>;
  if (typeof window !== 'string' || !detachedWindowLabel.test(window)) return null;
  if (typeof read !== 'boolean' || typeof entry !== 'object' || entry === null) return null;
  const { source, level, title, body } = entry as Record<string, unknown>;
  if (!isOneOf(activitySources, source) || !isOneOf(activityLevels, level)) return null;
  if (typeof title !== 'string' || typeof body !== 'string') return null;
  return { window, read, entry: { source, level, title: title.slice(0, titleLimit), body } };
}

/** Run by the main window: entries from independent windows join its list. */
export function listenToWindows() {
  if (!desktop) return () => {};
  const stop = listen<unknown>(activityEvent, (event) => {
    const message = parseActivityMessage(event.payload);
    if (!message) return;
    const open: Handoff = { kind: 'window', label: message.window };
    activityLog.add({ ...message.entry, open }, message.read);
  });
  return () => void stop.then((unlisten) => unlisten());
}

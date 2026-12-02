import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ActivityLog,
  activityLimit,
  activityLog,
  parseActivityMessage,
  reportActivity,
  unreadCount,
  type NewActivity,
} from './activity';
import { call } from './ipc';
import { NotificationLimiter } from './notifications';

vi.mock('./ipc', () => ({
  desktop: false,
  call: vi.fn(() => Promise.resolve()),
  errorText: (e: unknown) => String(e),
}));

const entry = (title: string, body = ''): NewActivity => ({
  source: 'terminal',
  level: 'info',
  title,
  body,
});

describe('activity log', () => {
  it('keeps the newest first and drops the oldest past the limit', () => {
    const log = new ActivityLog();
    for (let i = 0; i < activityLimit + 5; i++) log.add(entry(`e${i}`), false, i * 10_000);
    const entries = log.snapshot();
    expect(entries).toHaveLength(activityLimit);
    expect(entries[0].title).toBe(`e${activityLimit + 4}`);
    expect(entries.at(-1)!.title).toBe('e5');
  });

  it('folds the same event repeated within seconds into one entry', () => {
    const log = new ActivityLog();
    log.add(entry('bell'), true, 1000);
    log.add(entry('bell'), false, 3000);
    log.add(entry('other'), false, 3500);
    log.add(entry('bell'), false, 4000);
    expect(log.snapshot().map((e) => [e.title, e.at, e.read])).toEqual([
      ['bell', 4000, false],
      ['other', 3500, false],
      ['bell', 3000, false],
    ]);
    const fresh = new ActivityLog();
    fresh.add(entry('bell'), true, 1000);
    fresh.add(entry('bell'), true, 7000);
    expect(fresh.snapshot()).toHaveLength(2);
  });

  it('marks entries read one by one or all at once', () => {
    const log = new ActivityLog();
    log.add(entry('a'), false, 0);
    log.add(entry('b'), false, 10_000);
    log.add(entry('c'), true, 20_000);
    expect(unreadCount(log.snapshot())).toBe(2);
    const [, b] = log.snapshot();
    log.markRead(b.id);
    expect(log.snapshot().map((e) => e.read)).toEqual([true, true, false]);
    log.markAllRead();
    expect(unreadCount(log.snapshot())).toBe(0);
  });

  it('tells listeners only of real changes', () => {
    const log = new ActivityLog();
    const heard = vi.fn();
    log.subscribe(heard);
    log.markAllRead();
    log.clear();
    expect(heard).not.toHaveBeenCalled();
    log.add(entry('a'), true, 0);
    log.markAllRead();
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('cleans what a server wrote before keeping it', () => {
    const log = new ActivityLog();
    log.add(entry('t', 'ok‮\u0007 done'), false, 0);
    expect(log.snapshot()[0].body).toBe('ok done');
  });
});

describe('reporting', () => {
  beforeEach(() => {
    activityLog.clear();
    vi.mocked(call).mockClear();
  });
  afterEach(() => vi.restoreAllMocks());
  const owner = {};

  it('notifies the OS only when allowed and the user looks elsewhere', () => {
    const limiter = new NotificationLimiter();
    reportActivity(entry('seen'), { owner, seen: true, os: true, limiter });
    reportActivity(entry('off'), { owner, seen: false, os: false, limiter });
    expect(call).not.toHaveBeenCalled();
    reportActivity(entry('away', 'body'), { owner, seen: false, os: true, limiter });
    expect(call).toHaveBeenCalledExactlyOnceWith('notification_show', {
      title: 'away',
      body: 'body',
    });
    expect(activityLog.snapshot().map((e) => [e.title, e.read])).toEqual([
      ['away', false],
      ['off', false],
      ['seen', true],
    ]);
  });

  it('keeps an entry the rate limit held back from the OS', () => {
    const limiter = new NotificationLimiter();
    reportActivity(entry('one'), { owner, seen: false, os: true, limiter });
    reportActivity(entry('two'), { owner, seen: false, os: true, limiter });
    expect(call).toHaveBeenCalledTimes(1);
    expect(activityLog.snapshot()).toHaveLength(2);
  });
});

describe('entries from another window', () => {
  const message = {
    window: 'terminal-abc',
    read: false,
    entry: { source: 'highlight', level: 'attention', title: 't', body: 'b' },
  };

  it('accepts a well formed entry and drops where it pointed', () => {
    const parsed = parseActivityMessage({ ...message, entry: { ...message.entry, open: 'x' } });
    expect(parsed).toEqual(message);
  });

  it('accepts a chat window as well (AC.4)', () => {
    const chat = { ...message, window: 'chat-6f1c2b3a-0d4e-4f5a-8b6c-7d8e9f0a1b2c' };
    expect(parseActivityMessage({ ...chat, entry: { ...chat.entry, source: 'chat' } })).toEqual({
      ...chat,
      entry: { ...chat.entry, source: 'chat' },
    });
    expect(parseActivityMessage({ ...message, window: 'chat-a/b' })).toBeNull();
    expect(parseActivityMessage({ ...message, window: 'settings-a' })).toBeNull();
  });

  it('refuses anything else', () => {
    expect(parseActivityMessage(null)).toBeNull();
    expect(parseActivityMessage({ ...message, window: 'main' })).toBeNull();
    expect(parseActivityMessage({ ...message, read: 'no' })).toBeNull();
    for (const bad of [{ source: 'mail' }, { level: 'panic' }, { title: 3 }, { body: null }])
      expect(parseActivityMessage({ ...message, entry: { ...message.entry, ...bad } })).toBeNull();
  });
});

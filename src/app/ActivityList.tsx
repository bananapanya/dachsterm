import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { activityLog, unreadCount, type ActivityEntry, type ActivityLevel } from '../lib/activity';
import { useHandoff } from '../lib/handoff';
import { activityTime } from './activityText';
import './activity.css';

const levelLabels: Record<ActivityLevel, string> = {
  info: '알림',
  attention: '확인 필요',
  error: '오류',
};

let openRequest: (() => void) | null = null;

/** Opens the list from the palette, whether or not anything is unread. */
export function showActivity() {
  openRequest?.();
}

function Row({ entry, now, choose }: { entry: ActivityEntry; now: number; choose: () => void }) {
  const time = activityTime(entry.at, now);
  return (
    <li>
      <button
        type="button"
        className={`activity-row ${entry.read ? '' : 'unread'}`}
        title={entry.body || entry.title}
        aria-label={[
          ...(entry.read ? [] : ['읽지 않음']),
          levelLabels[entry.level],
          entry.title,
          ...(entry.body ? [entry.body] : []),
          time,
        ].join(' · ')}
        onClick={choose}
      >
        <span className={`activity-level ${entry.level}`} aria-hidden="true" />
        <strong className="activity-title">{entry.title}</strong>
        <span className="activity-time">{time}</span>
        {entry.body && <span className="activity-body">{entry.body}</span>}
      </button>
    </li>
  );
}

/**
 * The status bar's count of events the user has not seen, there only while some are unread. A
 * row goes back to where it happened, as a handoff, and is then read.
 */
export function ActivityList() {
  const entries = useSyncExternalStore(activityLog.subscribe, activityLog.snapshot);
  const handoff = useHandoff();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLElement>(null);
  const unread = unreadCount(entries);
  // Counts the palette's requests; each moves the focus into the list once it is drawn.
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    const request = () => {
      setNow(Date.now());
      setOpen(true);
      setAsked((n) => n + 1);
    };
    openRequest = request;
    return () => {
      if (openRequest === request) openRequest = null;
    };
  }, []);
  useEffect(() => {
    if (!asked) return;
    // After the palette, which gives the focus back to where it was as it closes.
    const frame = requestAnimationFrame(() => list.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [asked]);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => {
      clearInterval(timer);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [open]);
  if (!open && !unread) return null;
  /** The button turns disabled, so the list keeps the focus and Esc still closes it. */
  const settle = (change: () => void) => {
    change();
    list.current?.focus();
  };
  const choose = (entry: ActivityEntry) => {
    setOpen(false);
    activityLog.markRead(entry.id);
    if (entry.open && handoff.can(entry.open.kind)) handoff.send(entry.open);
  };
  return (
    <div
      ref={root}
      className="activity"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      {open && (
        <section ref={list} className="activity-popover" aria-label="활동" tabIndex={-1}>
          <header className="activity-head">
            <strong>활동</strong>
            <button
              type="button"
              disabled={!unread}
              onClick={() => settle(() => activityLog.markAllRead())}
            >
              모두 읽음
            </button>
            <button
              type="button"
              disabled={!entries.length}
              onClick={() => settle(() => activityLog.clear())}
            >
              비우기
            </button>
          </header>
          {entries.length ? (
            <ul>
              {entries.map((entry) => (
                <Row key={entry.id} entry={entry} now={now} choose={() => choose(entry)} />
              ))}
            </ul>
          ) : (
            <p className="activity-empty">
              아직 기록된 활동이 없습니다. 앱을 다시 시작하면 비워집니다.
            </p>
          )}
        </section>
      )}
      <button
        ref={toggle}
        type="button"
        className="activity-toggle"
        aria-expanded={open}
        aria-label={unread ? `활동 · 읽지 않음 ${unread}건` : '활동'}
        title="지나간 알림"
        onClick={() => {
          setNow(Date.now());
          setOpen((v) => !v);
        }}
      >
        활동{unread > 0 && <span className="activity-count">{unread}</span>}
      </button>
    </div>
  );
}

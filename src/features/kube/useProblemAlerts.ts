import { useCallback, useEffect, useRef, useState } from 'react';
import { recordActivity, showNotification } from '../../lib/activity';
import { sessionTab } from '../../lib/handoff';
import type { IssueLog } from './history';
import { alertMessage, readAlertPref, writeAlertPref } from './problemAlerts';
import type { Problem } from './problems';

export function useAlertPref(session: string) {
  const [on, setOn] = useState(() => readAlertPref(session));
  const change = useCallback(
    (next: boolean) => {
      setOn(next);
      writeAlertPref(session, next);
    },
    [session],
  );
  return [on, change] as const;
}

/**
 * Puts new problems in the activity list and sends them to the OS through the app's shared rate
 * limit. What the limit refuses waits and goes with the next poll, because a problem must not
 * vanish for arriving at a busy moment. Returns why the last notification failed.
 */
export function useProblemAlerts(
  issues: IssueLog,
  enabled: boolean,
  sessionName: string,
  onScreen: boolean,
  tabId: string,
) {
  const [error, setError] = useState('');
  const handled = useRef(0);
  const waiting = useRef<Problem[]>([]);
  const limiterKey = useRef({});

  useEffect(() => {
    const fresh = issues.alerts.filter((alert) => alert.id > handled.current);
    handled.current = issues.alerts.at(-1)?.id ?? handled.current;
    // Turning alerts on must not report what happened while they were off.
    if (!enabled) {
      waiting.current = [];
      return;
    }
    // The user is already looking at this workspace, and the list and its count show the problem.
    const seen = onScreen && document.hasFocus();
    if (fresh.length) {
      const message = alertMessage(
        sessionName,
        fresh.map((alert) => alert.problem),
      );
      recordActivity({ source: 'kube', level: 'error', ...message, open: sessionTab(tabId) }, seen);
    }
    waiting.current.push(...fresh.map((alert) => alert.problem));
    if (!waiting.current.length) return;
    if (seen) {
      waiting.current = [];
      return;
    }
    if (!showNotification(limiterKey.current, alertMessage(sessionName, waiting.current), setError))
      return;
    waiting.current = [];
    setError('');
  }, [issues, enabled, sessionName, onScreen, tabId]);

  return error;
}

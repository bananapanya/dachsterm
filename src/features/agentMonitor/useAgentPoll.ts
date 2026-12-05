import { useEffect, useRef, useState } from 'react';
import { call, desktop, errorText } from '../../lib/ipc';
import type { Snapshot } from './types';

/** How long after one read ends the next begins. */
const INTERVAL_MS = 2000;
/** How often a read also lists the ended sessions; the first read after opening always does. */
const ENDED_MS = 30_000;

/** A connected SSH tab's connection, whose server the monitor reads. */
export type SshSource = { connectionId: string; label: string };

/**
 * Reads the sessions every two seconds while `active` and the window is shown. A read starts only
 * after the previous one ended, so a slow server never piles up requests. `sources` is asked at
 * each read, so tabs opened or closed meanwhile count. The ended sessions are listed in the same
 * read when the monitor opens and every half minute after.
 */
export function useAgentPoll(
  sources: () => SshSource[],
  active: boolean,
  receive: (snapshot: Snapshot) => void,
) {
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ sources, receive });
  useEffect(() => {
    latest.current = { sources, receive };
  });
  useEffect(() => {
    if (!active || !desktop) return;
    let stopped = false;
    let timer: number | undefined;
    let endedAt = -Infinity;
    const run = async () => {
      timer = undefined;
      if (stopped) return;
      if (document.visibilityState === 'hidden') {
        timer = window.setTimeout(run, INTERVAL_MS);
        return;
      }
      try {
        const ended = Date.now() - endedAt >= ENDED_MS;
        const snapshot = await call<Snapshot>('agent_monitor_poll', {
          ssh: latest.current.sources(),
          wsl: true,
          ended,
        });
        if (ended) endedAt = Date.now();
        if (stopped) return;
        setError(null);
        latest.current.receive(snapshot);
      } catch (failure) {
        if (!stopped) setError(errorText(failure));
      }
      if (!stopped) timer = window.setTimeout(run, INTERVAL_MS);
    };
    void run();
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [active]);
  return error;
}

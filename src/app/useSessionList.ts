import { useCallback, useEffect, useRef, useState } from 'react';
import { call, desktop, errorText, type Snapshot } from '../lib/ipc';

/**
 * The saved sessions and groups. Two changes in a row ask twice, and the first answer can come
 * last: only the newest request's answer is used, or an old profile would come back.
 */
export function useSessionList(setError: (message: string) => void) {
  const [snapshot, setSnapshot] = useState<Snapshot>({ profiles: [], groups: [] });
  const newest = useRef(0);
  const refresh = useCallback(async () => {
    if (!desktop) return;
    const request = ++newest.current;
    try {
      const next = await call<Snapshot>('sessions');
      if (request !== newest.current) return;
      setSnapshot(next);
      if (next.credentialWarning) setError(next.credentialWarning);
    } catch (e) {
      if (request === newest.current) setError(errorText(e));
    }
  }, [setError]);
  // SQLite is an external store; refresh sets state only after the IPC response.
  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);
  return { snapshot, refresh };
}

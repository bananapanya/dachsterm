import { useCallback, useEffect, useRef, useState } from 'react';
import { call, errorText } from '../../lib/ipc';
import type { FileEntry, FileListing } from './fileList';

/** Navigation takes precedence over a background refresh of the previous folder. */
export function useRemoteListing(id: string, connected: boolean, fail: (message: string) => void) {
  const [listing, setListing] = useState<FileListing>({ path: '.', entries: [] });
  const [selectedEntries, setSelectedEntries] = useState<FileEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);
  const shown = useRef('.');
  const requested = useRef('.');

  const load = useCallback(
    async (path: string, select?: string) => {
      const request = ++latest.current;
      requested.current = path;
      setBusy(true);
      fail('');
      try {
        const data = await call<FileListing>('sftp_list', { id, path });
        if (request !== latest.current) return;
        const sameDirectory = data.path === shown.current;
        shown.current = data.path;
        setListing(data);
        // Expanded rows have names relative to the listing and are absent from its top-level entries.
        setSelectedEntries((previous) => {
          const row =
            data.entries.find((item) => item.name === select) ??
            (sameDirectory && select?.includes('/')
              ? previous.find((item) => item.name === select)
              : undefined);
          return row ? [row] : [];
        });
      } catch (error) {
        if (request === latest.current) fail(errorText(error));
      } finally {
        if (request === latest.current) {
          requested.current = shown.current;
          setBusy(false);
        }
      }
    },
    [id, fail],
  );

  useEffect(() => {
    // Synchronize the remote filesystem when the connection becomes ready.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (connected) void load('.');
  }, [connected, load]);

  function refresh(directory: string, select?: string) {
    if (directory === shown.current && directory === requested.current)
      return load(directory, select);
  }
  return { listing, busy, load, refresh, selectedEntries, setSelectedEntries };
}

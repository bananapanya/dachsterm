import { useEffect } from 'react';
import { call, errorText } from '../../lib/ipc';
import type { TerminalSession } from '../terminal/session';

/** Where a panel with no tab behind it was last, per shell, so the sidebar comes back there. */
const lastFolders = new Map<string, string>();

/** A panel's folder memory: its tab's, or for a panel of this PC with no tab, one per shell. */
export function folderMemory(session: TerminalSession | undefined, targetId: string) {
  return {
    recall: () => (session ? session.fileLocation() : lastFolders.get(targetId)),
    remember(path: string) {
      if (session) session.rememberFileLocation(path);
      else lastFolders.set(targetId, path);
    },
  };
}

/**
 * Lists a local panel's first folder: where it was last, else the shell's home folder. A tab's
 * terminal wins once it has reported its own folder, which the panel then follows.
 */
export function useLocalStart(
  session: TerminalSession | undefined,
  targetId: string,
  load: (path: string) => Promise<unknown>,
  fail: (message: string) => void,
) {
  useEffect(() => {
    let alive = true;
    void (async () => {
      const start =
        folderMemory(session, targetId).recall() ??
        (await call<string>('local_files_home', { targetId }));
      const followed = session?.wantsDirectoryFollow() && session.snapshot().directory;
      if (alive && !followed) await load(start);
    })().catch((e) => {
      if (alive) fail(errorText(e));
    });
    return () => {
      alive = false;
    };
  }, [fail, load, session, targetId]);
}

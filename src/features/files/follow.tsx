import { tr } from '../../lib/i18n';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { TerminalSession } from '../terminal/session';

const noSubscribe = () => () => {};
const noState = () => null;

/**
 * Shared by the remote and local panels, because a connection's terminal drives both. A local
 * panel with no tab has no terminal to follow.
 */
export function useDirectoryFollow(
  session: TerminalSession | undefined,
  load: (path: string) => unknown,
  paused = false,
) {
  const [follow, setFollow] = useState(() => session?.wantsDirectoryFollow() ?? false);
  const lastDirectory = useRef<string | null>(null);
  const state = useSyncExternalStore(
    session?.subscribe ?? noSubscribe,
    session?.snapshot ?? noState,
  );
  const status = state?.status;
  const directory = state?.directory;
  useEffect(() => {
    if (
      follow &&
      !paused &&
      status === 'connected' &&
      directory &&
      directory !== lastDirectory.current
    ) {
      lastDirectory.current = directory;
      void load(directory);
    }
  }, [follow, load, paused, directory, status]);
  return {
    follow,
    setFollow(value: boolean) {
      lastDirectory.current = null;
      session?.setFollowDirectory(value);
      setFollow(value);
    },
  };
}

export function FollowControl({
  session,
  follow,
  setFollow,
}: {
  session: TerminalSession;
  follow: boolean;
  setFollow: (value: boolean) => void;
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const waiting = state.directoryHook === 'waiting';
  const unavailable = follow && !state.directory && !waiting;
  const tmux = !!session.profile.tmuxSession;
  return (
    <>
      <label>
        <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
        {tr('sftp.follow.followTerminalPath')}
      </label>
      {tmux && follow && (
        <button
          aria-label={tr('sftp.follow.getTmuxPath')}
          disabled={state.status !== 'connected'}
          title={tr('sftp.follow.movesToFolderInActive')}
          onClick={() => void session.syncTmuxDirectory()}
        >
          {tr('sftp.follow.getPath')}
        </button>
      )}
      {unavailable && !tmux && (
        <small className="file-follow-note">
          {session.canTypeDirectoryHook
            ? tr('sftp.follow.pathNotificationOffConnectableFrom')
            : tr('sftp.follow.thisShellDoesNotSupport')}
          {session.canTypeDirectoryHook && (
            <button
              aria-label={tr('sftp.follow.connectShellPathNotification')}
              disabled={state.status !== 'connected'}
              title={tr('sftp.follow.addsPathNotificationToThe')}
              onClick={() => session.typeDirectoryHook()}
            >
              {tr('tree.connections')}
            </button>
          )}
        </small>
      )}
    </>
  );
}

import { tr } from '../../lib/i18n';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { TerminalSession } from '../terminal/session';

/** Shared by the remote and local panels, because a connection's terminal drives both. */
export function useDirectoryFollow(
  session: TerminalSession,
  load: (path: string) => unknown,
  paused = false,
) {
  const [follow, setFollow] = useState(() => session.wantsDirectoryFollow());
  const lastDirectory = useRef<string | null>(null);
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  useEffect(() => {
    if (
      follow &&
      !paused &&
      state.status === 'connected' &&
      state.directory &&
      state.directory !== lastDirectory.current
    ) {
      lastDirectory.current = state.directory;
      void load(state.directory);
    }
  }, [follow, load, paused, state.directory, state.status]);
  return {
    follow,
    setFollow(value: boolean) {
      lastDirectory.current = null;
      session.setFollowDirectory(value);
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

import { useRef, useState } from 'react';
import type { TerminalSession } from '../features/terminal/session';
import type { Profile } from '../lib/ipc';
import { AuthDialog } from './AuthDialog';
import type { Opening } from './tabOpening';

/** A connection waiting for its password or Passphrase. */
export type AuthRequest = { profile: Profile; session?: TerminalSession; opening?: Opening };

/**
 * Password prompts one after another. A second request used to replace the first, whose tab then
 * never opened; now each waits its turn, and closing one, by connecting or cancelling, shows the next.
 */
export function useAuthQueue(
  connect: (request: AuthRequest, value: string, remember: boolean) => void,
) {
  const [queue, setQueue] = useState<{ id: number; request: AuthRequest }[]>([]);
  const next = useRef(0);
  const head = queue[0];
  return {
    ask: (request: AuthRequest) => setQueue((q) => [...q, { id: next.current++, request }]),
    dialog: head && (
      <AuthDialog
        key={head.id}
        profile={head.request.profile}
        connect={(value, remember) => connect(head.request, value, remember)}
        close={() => setQueue((q) => q.filter((item) => item !== head))}
      />
    ),
  };
}

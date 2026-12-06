import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Profile } from './ipc';
import { SourceLink, sourceOf, type SourceMode } from './sourceLink';

/** False when the vault has to unlock first; `retry` then runs once it has. */
export type VaultReady = (retry: () => void) => Promise<boolean>;

/** A tool tab's source. Closing the tab, or going back to local, lets go of the remote link. */
export function useSource(vaultReady: VaultReady) {
  const [link] = useState(() => new SourceLink());
  const state = useSyncExternalStore(link.subscribe, link.snapshot);
  const [mode, setMode] = useState<SourceMode>('local');
  const pending = useRef(0);
  useEffect(
    () => () => {
      pending.current++;
      link.release();
    },
    [link],
  );
  function release() {
    pending.current++;
    link.release();
  }
  function pick(profile: Profile) {
    const version = ++pending.current;
    if (link.snapshot().profile?.id !== profile.id) link.release();
    async function open() {
      if (version !== pending.current) return;
      if (profile.hasSecret && !(await vaultReady(() => void open()))) return;
      if (version === pending.current) await link.open(profile);
    }
    void open();
  }
  return {
    mode,
    link: state,
    source: sourceOf(mode, state),
    chooseLocal: () => {
      setMode('local');
      release();
    },
    chooseRemote: () => setMode('remote'),
    pick,
    retry: () => {
      if (state.profile) void pick(state.profile);
    },
    trust: (accept: boolean) => void link.trust(accept),
    reply: (responses: string[]) => link.reply(responses),
    cancel: release,
  };
}
export type SourceControl = ReturnType<typeof useSource>;

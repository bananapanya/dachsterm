import { useEffect, useEffectEvent, useState } from 'react';
import type { Profile } from '../../../lib/ipc';
import type { Source, SourceMode } from '../../../lib/sourceLink';
import { useSource, type VaultReady } from '../../../lib/useSource';
import { effectiveOrigin, originName } from './origin';

export type OriginAccess = {
  profiles: Profile[];
  live: (id: string) => boolean;
  vaultReady: VaultReady;
};

export function useRequestOrigin(
  { profiles, vaultReady }: OriginAccess,
  override: string,
  inherited: string,
  ready: boolean,
  change: (id: string) => void,
) {
  const control = useSource(vaultReady);
  const [picking, setPicking] = useState(false);
  const id = effectiveOrigin(override, inherited);
  const profile = profiles.find((p) => p.protocol === 'ssh' && p.id === id);
  const profileId = ready ? profile?.id : undefined;
  const connect = useEffectEvent(() => {
    control.chooseLocal();
    if (profile && ready) {
      control.chooseRemote();
      control.pick(profile);
    }
  });
  useEffect(() => connect(), [profileId]);
  const select = (next: string) => {
    setPicking(false);
    change(next);
  };
  const mode: SourceMode = picking || id !== 'local' ? 'remote' : 'local';
  // A late login or a deleted profile must never send through a previous link or this PC.
  let source: Source | null = null;
  if (ready && !picking) {
    if (id === 'local') source = { kind: 'local' };
    else if (profile && control.link.profile?.id === id && control.source?.kind === 'remote')
      source = control.source;
  }
  const label = originName(id, profiles);
  return {
    label,
    source,
    name: source?.kind === 'remote' ? profile?.name : undefined,
    missing: ready && id !== 'local' && !profile,
    // An inherited session can also require a trust decision or interactive login.
    needsAttention: !!profile && control.link.status !== 'connected',
    picker: {
      ...control,
      mode,
      chooseLocal: () => select('local'),
      chooseRemote: () => (profile ? select(profile.id) : setPicking(true)),
      pick: (p: Profile) => {
        select(p.id);
        if (p.id === id) control.pick(p);
      },
      retry: () => {
        if (profile) control.pick(profile);
      },
    },
    inherit: {
      active: !override && !picking,
      select: () => select(''),
      label: originName(inherited, profiles),
    },
  };
}

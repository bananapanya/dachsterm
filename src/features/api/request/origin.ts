import { tr } from '../../../lib/i18n';
import type { Profile } from '../../../lib/ipc';

/** Empty means inherit. Only the saved profile ID crosses sessions, never the active link ID. */
export function effectiveOrigin(request?: string, environment?: string, collection?: string) {
  return request || environment || collection || 'local';
}

export function originName(id: string, profiles: Profile[]) {
  if (id === 'local') return tr('api.request.local');
  return (
    profiles.find((p) => p.protocol === 'ssh' && p.id === id)?.name ??
    tr('api.origin.unavailable', { id })
  );
}

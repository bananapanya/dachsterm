import { tr } from '../../lib/i18n';
import type { Profile } from '../../lib/ipc';

/** Only the kind of screen is chosen here. Detection happens in the tab on the first connection. */
export function WorkspaceField({
  profile,
  field,
}: {
  profile: Profile;
  field: (key: 'workspace', value: NonNullable<Profile['workspace']>) => void;
}) {
  return (
    <label className="wide">
      {tr('sessions.workspaceField.screenAfterConnection')}
      <select
        aria-label={tr('sessions.workspaceField.screenAfterConnection')}
        value={profile.workspace ?? 'terminal'}
        onChange={(e) => field('workspace', e.target.value as NonNullable<Profile['workspace']>)}
      >
        <option value="terminal">{tr('settings.terminal')}</option>
        <option value="kubernetes">{tr('sessions.workspaceField.kubernetes')}</option>
      </select>
    </label>
  );
}

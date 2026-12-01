import { tr } from '../../lib/i18n';
import type { Profile } from '../../lib/ipc';

/** Keeps the form's own limits next to the only field that uses them. */
export function TmuxField({
  profile,
  field,
}: {
  profile: Profile;
  field: (key: 'tmuxSession', value: string) => void;
}) {
  return (
    <label className="wide">
      {tr('sessions.tmuxField.tmuxSessionNameOptional')}
      <input
        value={profile.tmuxSession ?? ''}
        maxLength={64}
        pattern="[A-Za-z0-9_\-]*"
        title={tr('sessions.tmuxField.alphanumericCharactersAndOnly')}
        placeholder={tr('sessions.tmuxField.leaveBlankToStartWith')}
        onChange={(e) => field('tmuxSession', e.target.value)}
      />
      <small>{tr('sessions.tmuxField.startFromATmuxSession')}</small>
    </label>
  );
}

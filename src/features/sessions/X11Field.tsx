import { tr } from '../../lib/i18n';
import type { Profile } from '../../lib/ipc';

/** X11 forwarding (CG.9): only relays to an X server the user already runs. */
export function X11Field({
  profile,
  field,
}: {
  profile: Profile;
  field: <K extends 'forwardX11' | 'x11Display'>(key: K, value: Profile[K]) => void;
}) {
  return (
    <div className="wide">
      <label className="checkbox">
        <input
          type="checkbox"
          checked={!!profile.forwardX11}
          onChange={(e) => field('forwardX11', e.target.checked)}
        />
        {tr('sessions.x11Field.x11ForwardingExternalXServer')}
      </label>
      <p className="field-help">{tr('sessions.x11Field.displaysServerLaunchedGraphicalProgram')}</p>
      {profile.forwardX11 && (
        <label>
          {tr('sessions.x11Field.xDisplayOptional')}
          <input
            maxLength={255}
            spellCheck={false}
            placeholder={tr('sessions.x11Field.leaveBlankForDisplayOr')}
            value={profile.x11Display ?? ''}
            onChange={(e) => field('x11Display', e.target.value.trim())}
          />
        </label>
      )}
    </div>
  );
}

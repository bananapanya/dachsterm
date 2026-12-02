import { tr } from '../../lib/i18n';
import type { Profile } from '../../lib/ipc';

/**
 * What a double-click on the session opens (AC.6): the app-wide choice in Settings → Agents, or a
 * terminal or the chat start screen for this session alone. Kept on this PC only.
 */
export function OpenAsField({
  profile,
  field,
}: {
  profile: Profile;
  field: (key: 'openAs', value: Profile['openAs']) => void;
}) {
  return (
    <label className="wide">
      {tr('sessions.openAsField.doubleClickOpens')}
      <select
        aria-label={tr('sessions.openAsField.doubleClickOpens')}
        value={profile.openAs ?? ''}
        onChange={(e) => field('openAs', (e.target.value || null) as Profile['openAs'])}
      >
        <option value="">{tr('sessions.openAsField.followSettings')}</option>
        <option value="terminal">{tr('settings.terminal')}</option>
        <option value="chat">{tr('sessions.openAsField.chat')}</option>
      </select>
    </label>
  );
}

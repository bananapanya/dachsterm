import { tr } from '../../lib/i18n';
import type { Profile } from '../../lib/ipc';

/** What `agent` and `interactive` logins mean, and which agent signs (CG.3). */
export function AgentLoginField({
  profile,
  field,
}: {
  profile: Profile;
  field: (key: 'agentSource', value: Profile['agentSource']) => void;
}) {
  return (
    <>
      {profile.auth === 'agent' && (
        <label className="wide">
          {tr('sessions.agentLoginField.authenticationAgent')}
          <select
            aria-label={tr('sessions.agentLoginField.authenticationAgent')}
            value={profile.agentSource ?? 'system'}
            onChange={(e) => field('agentSource', e.target.value as Profile['agentSource'])}
          >
            <option value="system">OpenSSH ssh-agent</option>
            <option value="pageant">{tr('sessions.agentLoginField.pageantWindowsOnly')}</option>
          </select>
          <small>{tr('sessions.agentLoginField.theAgentSharesTheSame')}</small>
        </label>
      )}
      <p className="muted wide">{tr('sessions.agentLoginField.theAgentSignsUsingRegistered')}</p>
    </>
  );
}

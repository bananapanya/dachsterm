import { tr } from '../../lib/i18n';
import type { Profile } from '../../lib/ipc';
import { needsUsername } from './protocol';

/**
 * Where a network session goes and how it logs in. A serial session has a device instead
 * (`SerialFields`).
 */
export function NetworkFields({
  profile,
  field,
  secretChanged,
}: {
  profile: Profile;
  field: <K extends keyof Profile>(key: K, value: Profile[K]) => void;
  /** The login method changed, so a typed secret is cleared; `forget` drops a saved one too. */
  secretChanged: (forget: boolean) => void;
}) {
  return (
    <>
      <div className="wide session-endpoint">
        <label>
          {tr('common.host')}
          <input
            required
            maxLength={253}
            placeholder="server.example.com"
            value={profile.host}
            onChange={(e) => field('host', e.target.value.trim())}
          />
        </label>
        <label>
          {tr('common.port')}
          <input
            required
            type="number"
            min={1}
            max={65535}
            value={profile.port}
            onChange={(e) => field('port', Number(e.target.value))}
          />
        </label>
      </div>
      <h3 className="wide session-form-heading">{tr('sessions.sessionForm.login')}</h3>
      {/* Telnet has no login method to choose, so the name takes the whole row. */}
      <label className={profile.protocol === 'telnet' ? 'wide' : undefined}>
        {tr('sessions.networkFields.user')}
        <input
          required={needsUsername(profile)}
          placeholder={
            (profile.protocol ?? 'ssh') === 'ssh'
              ? tr('sessions.networkFields.leaveBlankToPromptDuring')
              : ''
          }
          maxLength={256}
          value={profile.username}
          onChange={(e) => field('username', e.target.value)}
        />
      </label>
      {profile.protocol !== 'telnet' && (
        <label>
          {tr('sessions.networkFields.authenticationMethod')}
          <select
            aria-label={tr('sessions.networkFields.authenticationMethod')}
            disabled={!!profile.protocol && profile.protocol !== 'ssh'}
            value={profile.auth}
            onChange={(e) => {
              field('auth', e.target.value as Profile['auth']);
              secretChanged(['agent', 'interactive'].includes(e.target.value));
            }}
          >
            <option value="password">{tr('ssh.password')}</option>
            <option value="key">{tr('sessions.networkFields.privateKey')}</option>
            <option value="agent">
              {tr('sessions.networkFields.sshAgentOsAuthenticationAgent')}
            </option>
            <option value="interactive">{tr('sessions.networkFields.serverPromptOtpMfa')}</option>
          </select>
        </label>
      )}
    </>
  );
}

import { tr } from '../../lib/i18n';
import { defaultChoice } from '../../components/Dialog';
import type { Profile } from '../../lib/ipc';
import { withAddress } from './address';
import { needsUsername } from './protocol';

/**
 * Where a network session goes and how it logs in. A serial session has a device instead
 * (`SerialFields`).
 */
export function NetworkFields({
  profile,
  field,
  change,
  secretChanged,
}: {
  profile: Profile;
  field: <K extends keyof Profile>(key: K, value: Profile[K]) => void;
  change: (update: (p: Profile) => Profile) => void;
  /** The login method changed, so a typed secret is cleared; `forget` drops a saved one too. */
  secretChanged: (forget: boolean) => void;
}) {
  return (
    <>
      <div className="wide session-endpoint">
        <label>
          {tr('common.host')}
          <input
            ref={defaultChoice}
            required
            // Room for a pasted command; the server's name itself is checked when it is saved.
            maxLength={1024}
            placeholder={tr('sessions.networkFields.hostExample')}
            value={profile.host}
            onChange={(e) => {
              const text = e.target.value;
              const pasted = (e.nativeEvent as InputEvent).inputType === 'insertFromPaste';
              change((p) => (pasted ? withAddress(p, text) : { ...p, host: text.trimStart() }));
            }}
            onBlur={(e) => {
              const text = e.target.value;
              change((p) => withAddress(p, text));
            }}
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

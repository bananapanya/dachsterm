import { tr } from '../../lib/i18n';
import { NewSshKeyButton } from '../../components/NewSshKey';
import type { Profile } from '../../lib/ipc';
import { isWindows } from '../../lib/platform';

/** The private key a session logs in with (a path, or a key made on the spot) and its optional
 *  OpenSSH certificate. Without one, `<key>-cert.pub` next to the key is used when it exists. */
export function LoginKeyField({
  profile,
  field,
}: {
  profile: Profile;
  field: (key: 'keyPath' | 'certPath', value: string) => void;
}) {
  return (
    <>
      <div className="wide login-key-field">
        <label>
          {tr('sessions.loginKeyField.privateKeyFilePath')}
          <input
            required
            placeholder={isWindows ? 'C:\\Users\\…\\.ssh\\id_ed25519' : '/Users/…/.ssh/id_ed25519'}
            value={profile.keyPath}
            onChange={(e) => field('keyPath', e.target.value)}
          />
        </label>
        <NewSshKeyButton created={(key) => field('keyPath', key.path)} />
      </div>
      <label className="wide">
        {tr('sessions.loginKeyField.certificateFilePathOptional')}
        <input
          maxLength={4096}
          placeholder={tr('sessions.loginKeyField.leaveBlankToWriteTo')}
          value={profile.certPath ?? ''}
          onChange={(e) => field('certPath', e.target.value)}
        />
        <small>{tr('sessions.loginKeyField.verifyCertificateValidityPeriodAnd')}</small>
      </label>
    </>
  );
}

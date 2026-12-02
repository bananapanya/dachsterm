import { richText, tr } from '../../lib/i18n';
import { KeyFileList } from '../../components/KeyFileList';
import { MAX_FORWARD_KEYS } from '../../components/keyFiles';
import type { Profile } from '../../lib/ipc';

type Field = <K extends keyof Profile>(key: K, value: Profile[K]) => void;

/** Which keys the built-in agent offers on this session (DX.11). Shown under the forwarding option. */
export function ForwardKeysField({ profile, field }: { profile: Profile; field: Field }) {
  return (
    <fieldset className="wide forward-keys">
      <legend>{tr('sessions.forwardKeysField.keyToTransmit')}</legend>
      {profile.auth === 'key' && (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={profile.forwardLoginKey ?? true}
            onChange={(e) => field('forwardLoginKey', e.target.checked)}
          />
          {tr('sessions.forwardKeysField.loginKeyPrivateKeyFile')}
        </label>
      )}
      <KeyFileList
        keys={profile.forwardKeys ?? []}
        change={(keys) => field('forwardKeys', keys)}
        placeholder={tr('sessions.forwardKeysField.exampleKeyRegisteredWithGit')}
      />
      <label className="checkbox">
        <input
          type="checkbox"
          checked={profile.forwardSystemAgent ?? true}
          onChange={(e) => field('forwardSystemAgent', e.target.checked)}
        />
        {tr('sessions.forwardKeysField.useSshAgentKeyFrom')}
      </label>
      <small>
        {richText('sessions.forwardKeysField.serverShowsOnlyPublicKeys', {
          MAX_FORWARD_KEYS,
        })}
      </small>
    </fieldset>
  );
}

import { tr } from '../../lib/i18n';
import type { Profile } from '../../lib/ipc';
import { ForwardKeysField } from './ForwardKeysField';

/** Off by default. Only these checkboxes turn them on: a session file never carries them. */
export function AgentForwardField({
  profile,
  field,
}: {
  profile: Profile;
  field: <K extends keyof Profile>(key: K, value: Profile[K]) => void;
}) {
  return (
    <>
      <div className="wide">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={!!profile.forwardAgent}
            onChange={(e) => field('forwardAgent', e.target.checked)}
          />
          {tr('sessions.agentForwardField.sshKeyTransferAgentForwarding')}
        </label>
        <p className="field-help">{tr('sessions.agentForwardField.allowsTheServerToSign')}</p>
      </div>
      {profile.forwardAgent && <ForwardKeysField profile={profile} field={field} />}
      <div className="wide">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={!!profile.forwardGitCredentials}
            onChange={(e) => field('forwardGitCredentials', e.target.checked)}
          />
          {tr('sessions.agentForwardField.httpsGitCredentialTransfer')}
        </label>
        <p className="field-help">
          {tr('sessions.agentForwardField.respondsToHttpsRepositoryGit')}
        </p>
      </div>
    </>
  );
}

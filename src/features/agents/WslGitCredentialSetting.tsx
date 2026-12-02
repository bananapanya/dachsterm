import { tr } from '../../lib/i18n';
import { isMac } from '../../lib/platform';
import { useLocalAgent } from './useLocalAgent';

/** Whether WSL tabs get HTTPS Git credentials from this PC. WSL exists on Windows only. */
export function WslGitCredentialSetting() {
  const { value, status, save } = useLocalAgent();
  if (isMac || !value) return null;
  return (
    <section
      className="dialog-section"
      aria-label={tr('agents.wslGitCredentialSetting.httpsGitCredentialsForWsl')}
    >
      <h3>{tr('agents.wslGitCredentialSetting.httpsGitCredentialsForWsl')}</h3>
      <p>{tr('agents.wslGitCredentialSetting.whenWslsGitAsksFor')}</p>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={value.wslGitCredentials}
          onChange={(e) => save({ ...value, wslGitCredentials: e.target.checked }, 'WSL')}
        />
        {tr('agents.wslGitCredentialSetting.provideHttpsGitCredentialsFor')}
      </label>
      {status && <p role="status">{status}</p>}
    </section>
  );
}

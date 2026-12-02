import { tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { call, desktop, errorText } from '../../lib/ipc';
import './agents.css';

type Saved = { host: string; username: string };

/**
 * HTTPS Git credentials saved from the card. Only host and user are listed: the values stay in
 * the OS store or the vault. Removing one also removes the stored value.
 */
export function GitCredentialSettings() {
  // Outside the app nothing is saved, and the list starts empty.
  const [saved, setSaved] = useState<Saved[] | null>(desktop ? null : []);
  const [status, setStatus] = useState('');
  useEffect(() => {
    if (!desktop) return;
    call<Saved[]>('git_credentials_saved')
      .then(setSaved)
      .catch((e) => {
        setSaved([]);
        setStatus(errorText(e));
      });
  }, []);
  async function forget(entry: Saved) {
    try {
      await call('git_credential_forget', { ...entry });
      setSaved((list) => list?.filter((e) => e !== entry) ?? null);
      setStatus('');
    } catch (e) {
      setStatus(errorText(e));
    }
  }
  return (
    <section
      className="dialog-section"
      aria-label={tr('agents.gitCredentialSettings.savedGitCredentials')}
    >
      <h3>{tr('agents.gitCredentialSettings.savedGitCredentials')}</h3>
      <p>{tr('agents.gitCredentialSettings.savedGitCredentialsEnteredDirectly')}</p>
      {saved?.length === 0 && (
        <p className="field-help">{tr('agents.gitCredentialSettings.noSavedCredentials')}</p>
      )}
      {saved && saved.length > 0 && (
        <ul className="git-credentials">
          {saved.map((entry) => (
            <li key={`${entry.host}\n${entry.username}`}>
              <span>
                <code>https://{entry.host}</code> · {entry.username}
              </span>
              <button
                type="button"
                aria-label={tr('agents.gitCredentialSettings.delete', {
                  host: entry.host,
                  username: entry.username,
                })}
                title={tr('common.delete')}
                onClick={() => void forget(entry)}
              >
                {tr('common.delete')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {status && <p role="alert">{status}</p>}
    </section>
  );
}

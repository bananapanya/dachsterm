import { useState } from 'react';
import { useTranslation, type MessageKey } from '../../lib/i18n';
import { call, errorText, type Profile } from '../../lib/ipc';
import {
  canSwitch,
  outcomeText,
  switchArgs,
  testText,
  warningTexts,
  type KeyInstallReport,
} from './keyInstall';

/** Stable, so it focuses the button once and not on every render. */
const focusOnMount = (button: HTMLButtonElement | null) => button?.focus();

const authNames: Record<Profile['auth'], MessageKey> = {
  password: 'ssh.password',
  key: 'keyInstall.otherKey',
  agent: 'keyInstall.agent',
  interactive: 'keyInstall.interactive',
};

/**
 * What the run did, and, once the key logged in, the separate offer to make the session use it.
 * Leaving the session as it is stays the default: the offer is not the focused button.
 */
export function KeyInstallResult({
  report,
  profile,
  keyPath,
  passphrase,
  saved,
  close,
}: {
  report: KeyInstallReport;
  /** Undefined if the session was deleted meanwhile. */
  profile: Profile | undefined;
  keyPath: string;
  /** The Passphrase given for the trial login, empty if none. */
  passphrase: () => string;
  saved: () => Promise<void>;
  close: () => void;
}) {
  const t = useTranslation();
  const [savePassphrase, setSavePassphrase] = useState(false);
  const [busy, setBusy] = useState(false);
  const [switched, setSwitched] = useState(false);
  const [error, setError] = useState('');
  const trial = testText(report);
  const offer = !switched && profile && canSwitch(profile, keyPath, report);
  async function switchLogin() {
    if (!profile) return;
    setBusy(true);
    setError('');
    try {
      await call(
        'save_session',
        switchArgs(profile, keyPath, savePassphrase ? passphrase() : null),
      );
      setSwitched(true);
      await saved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div role="status" className="key-install-result">
        <p>{outcomeText(report)}</p>
        {warningTexts(report).map((text) => (
          <p key={text} className="key-install-warning">
            {text}
          </p>
        ))}
        {trial && <p>{trial}</p>}
        {switched && <p>{t('keyInstall.switched')}</p>}
      </div>
      {offer && (
        <div className="key-install-switch">
          <p>{t('keyInstall.switchOffer', { auth: t(authNames[profile.auth]) })}</p>
          {!!passphrase() && (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={savePassphrase}
                onChange={(e) => setSavePassphrase(e.target.checked)}
              />
              {t('keyInstall.savePassphrase')}
            </label>
          )}
          <button type="button" disabled={busy} onClick={() => void switchLogin()}>
            {t('keyInstall.switch')}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="primary" ref={focusOnMount} onClick={close}>
          {t('common.close')}
        </button>
      </div>
    </>
  );
}

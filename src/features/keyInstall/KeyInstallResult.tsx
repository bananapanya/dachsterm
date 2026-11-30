import { useState } from 'react';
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

const authNames: Record<Profile['auth'], string> = {
  password: '비밀번호',
  key: '다른 개인키',
  agent: 'SSH agent',
  interactive: '서버 질문',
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
        {switched && <p>이 세션의 인증을 이 키로 바꿨습니다.</p>}
      </div>
      {offer && (
        <div className="key-install-switch">
          <p>
            이 세션의 지금 인증 방식은 {authNames[profile.auth]}입니다. 이 키로 로그인하게 바꿀 수
            있습니다.
          </p>
          {!!passphrase() && (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={savePassphrase}
                onChange={(e) => setSavePassphrase(e.target.checked)}
              />
              Passphrase도 저장
            </label>
          )}
          <button type="button" disabled={busy} onClick={() => void switchLogin()}>
            이 세션의 인증을 이 키로 바꾸기
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="primary" ref={focusOnMount} onClick={close}>
          닫기
        </button>
      </div>
    </>
  );
}

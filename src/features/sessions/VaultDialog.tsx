import { onLocaleChange, tr } from '../../lib/i18n';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Dialog } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import { call, errorText } from '../../lib/ipc';
import './vault.css';
export type VaultStatus = { enabled: boolean; unlocked: boolean; seconds: number };
type RevealProfile = { id: string; name: string };

function buildVaultSummary() {
  return tr('sessions.vaultDialog.serverPasswordAndPassphraseAre');
}
export let vaultSummary = buildVaultSummary();
onLocaleChange(() => {
  vaultSummary = buildVaultSummary();
});

/** The master password as its own dialog: asked before a connection, or to show a saved secret. */
export function VaultDialog({
  close,
  revealProfile,
  unlocked,
}: {
  close: () => void;
  revealProfile?: RevealProfile;
  unlocked?: () => void;
}) {
  return (
    <Dialog
      title={
        revealProfile
          ? tr('sessions.vaultDialog.viewSavedPassword', { name: revealProfile.name })
          : tr('sessions.vaultDialog.masterPassword')
      }
      description={
        revealProfile ? tr('sessions.vaultDialog.confirmTheMasterPasswordEach') : vaultSummary
      }
      size="small"
      close={close}
    >
      <VaultPanel revealProfile={revealProfile} unlocked={unlocked} done={close} />
    </Dialog>
  );
}

/** Status, unlock, change and lock for the master password. Settings shows it in place. */
export function VaultPanel({
  revealProfile,
  unlocked,
  done,
}: {
  revealProfile?: RevealProfile;
  unlocked?: () => void;
  done?: () => void;
}) {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [mode, setMode] = useState('unlock');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [visible, setVisible] = useState(false);
  const current = useRef<HTMLInputElement>(null);
  const next = useRef<HTMLInputElement>(null);
  const confirm = useRef<HTMLInputElement>(null);
  const shown = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const revealEpoch = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function hide() {
    revealEpoch.current += 1;
    if (timer.current) clearTimeout(timer.current);
    if (shown.current) shown.current.value = '';
    setVisible(false);
  }
  useEffect(() => {
    alive.current = true;
    void call<VaultStatus>('vault_status')
      .then((s) => {
        if (alive.current) {
          setStatus(s);
          setMode(s.enabled ? 'unlock' : 'configure');
        }
      })
      .catch((e) => {
        if (alive.current) setError(errorText(e));
      });
    const blur = () => {
      revealEpoch.current += 1;
      if (shown.current) shown.current.value = '';
      setVisible(false);
    };
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', blur);
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', blur);
    };
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    hide();
    const epoch = revealEpoch.current;
    setError('');
    setMessage('');
    const password = current.current?.value ?? '';
    const newPassword = next.current?.value ?? '';
    const confirmation = confirm.current?.value ?? '';
    if (current.current) current.current.value = '';
    if (next.current) next.current.value = '';
    if (confirm.current) confirm.current.value = '';
    if (mode === 'configure' && newPassword !== confirmation) {
      setError(tr('sessions.vaultDialog.theNewMasterPasswordDoes'));
      return;
    }
    setBusy(true);
    try {
      const action = mode === 'configure' ? 'configure' : revealProfile ? 'reveal' : 'unlock';
      const value = await call<string | null>('vault_action', {
        action,
        password,
        newPassword: mode === 'configure' ? newPassword : null,
        profileId: revealProfile?.id ?? null,
      });
      if (!alive.current) return;
      if (action === 'reveal' && value !== null) {
        if (epoch !== revealEpoch.current) return;
        if (shown.current) shown.current.value = value;
        setVisible(true);
        timer.current = setTimeout(hide, 30000);
      } else if (action === 'unlock' && unlocked) {
        unlocked();
        done?.();
      } else {
        setMessage(
          action === 'configure'
            ? tr('sessions.vaultDialog.masterPasswordSaved')
            : tr('sessions.vaultDialog.sessionUnlockedFor5Minutes'),
        );
        setMode('unlock');
      }
      const s = await call<VaultStatus>('vault_status');
      if (alive.current) setStatus(s);
    } catch (e) {
      if (alive.current) setError(errorText(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function lock() {
    hide();
    try {
      await call('vault_lock');
      setStatus(await call<VaultStatus>('vault_status'));
      setMessage(tr('sessions.vaultDialog.passwordVaultLocked'));
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <div className="vault-panel">
      {status && (
        <p className={`vault-state ${status.unlocked ? 'open' : ''}`} role="status">
          <Icon name="lock" size={14} />
          {status.enabled
            ? status.unlocked
              ? tr('sessions.vaultDialog.unlockedAutomaticallyLocksAfter5')
              : tr('sessions.vaultDialog.lockedPromptForMasterPassword')
            : tr('sessions.vaultDialog.noMasterPasswordUsingOnly')}
        </p>
      )}
      {status && (
        <form onSubmit={(e) => void submit(e)}>
          {(status.enabled || mode !== 'configure') && (
            <label>
              {tr('sessions.vaultDialog.currentMasterPassword')}
              <input ref={current} type="password" required autoComplete="off" maxLength={1024} />
            </label>
          )}
          {mode === 'configure' && (
            <>
              <label>
                {tr('sessions.vaultDialog.newMasterPassword')}
                <input
                  ref={next}
                  type="password"
                  required
                  minLength={12}
                  maxLength={1024}
                  autoComplete="new-password"
                />
              </label>
              <label>
                {tr('sessions.vaultDialog.confirmNewMasterPassword')}
                <input
                  ref={confirm}
                  type="password"
                  required
                  minLength={12}
                  maxLength={1024}
                  autoComplete="new-password"
                />
              </label>
              <p className="field-help">{tr('sessions.vaultDialog.mustBe12CharactersOr')}</p>
            </>
          )}
          {revealProfile && mode !== 'configure' && (
            <p className="field-help">{tr('sessions.vaultDialog.hidesAfter30SecondsOr')}</p>
          )}
          <div className="form-actions">
            {status.enabled && !revealProfile && (
              <button
                type="button"
                className="start"
                disabled={busy}
                onClick={() => {
                  hide();
                  setMode(mode === 'configure' ? 'unlock' : 'configure');
                }}
              >
                {mode === 'configure'
                  ? tr('sessions.vaultDialog.goBackToUnlock')
                  : tr('sessions.vaultDialog.changeMasterPassword')}
              </button>
            )}
            {status.unlocked && (
              <button type="button" disabled={busy} onClick={() => void lock()}>
                {tr('sessions.vaultDialog.lockNow')}
              </button>
            )}
            <button className="primary" disabled={busy}>
              {busy
                ? tr('sessions.vaultDialog.processing')
                : mode === 'configure'
                  ? tr('sessions.vaultDialog.storeMasterPassword')
                  : revealProfile
                    ? tr('sessions.vaultDialog.showPasswordAfterConfirmation')
                    : tr('sessions.vaultDialog.unlock')}
            </button>
          </div>
        </form>
      )}
      <div hidden={!visible} className="secret-reveal">
        <label>
          {tr('sessions.vaultDialog.storedPassword')}
          <input
            ref={shown}
            readOnly
            autoComplete="off"
            spellCheck={false}
            aria-label={tr('sessions.vaultDialog.storedPassword')}
          />
        </label>
        <button onClick={hide}>{tr('sessions.vaultDialog.hidePassword')}</button>
      </div>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

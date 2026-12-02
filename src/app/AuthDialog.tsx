import { useRef } from 'react';
import { Dialog } from '../components/Dialog';
import { useTranslation } from '../lib/i18n';
import type { Profile } from '../lib/ipc';

/** Asks for the password or passphrase of a connection that has none saved. */
export function AuthDialog({
  profile,
  connect,
  close,
}: {
  profile: Profile;
  connect(value: string, remember: boolean): void;
  close(): void;
}) {
  const t = useTranslation();
  const secret = useRef<HTMLInputElement>(null);
  return (
    <Dialog
      title={t('ssh.signIn', { name: profile.name })}
      description={`${profile.username && `${profile.username}@`}${profile.host}:${profile.port}`}
      size="small"
      close={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const value = secret.current?.value ?? '';
          if (secret.current) secret.current.value = '';
          const remember = new FormData(e.currentTarget).get('rememberSecret') === 'on';
          connect(value, remember);
          close();
        }}
      >
        <label>
          {profile.auth === 'key' ? t('ssh.passphrase') : t('ssh.password')}
          <input ref={secret} type="password" autoComplete="off" autoFocus maxLength={16384} />
        </label>
        <label className="checkbox">
          <input type="checkbox" name="rememberSecret" />
          {t('ssh.remember')}
        </label>
        <p className="field-help">{t('ssh.rememberHelp')}</p>
        <div className="form-actions">
          <button type="button" onClick={close}>
            {t('common.cancel')}
          </button>
          <button className="primary">{t('ssh.connect')}</button>
        </div>
      </form>
    </Dialog>
  );
}

import { Dialog } from '../components/Dialog';
import { richText, useTranslation } from '../lib/i18n';
import type { Profile } from '../lib/ipc';

/** Asks before a saved session and its stored secrets are deleted. Open connections stay. */
export function RemoveSessionDialog({
  profile,
  remove,
  close,
}: {
  profile: Profile;
  /** Deletes the session; true when it was deleted, so the dialog can close. */
  remove: () => Promise<boolean>;
  close: () => void;
}) {
  const t = useTranslation();
  return (
    <Dialog title={t('app.app.sessionDelete')} size="small" close={close}>
      <p>
        {richText('app.app.clearAuthenticationInfoFromSession', {
          value1: <strong>{profile.name}</strong>,
        })}
      </p>
      <div className="form-actions">
        <button onClick={close}>{t('common.cancel')}</button>
        <button
          className="danger"
          onClick={() =>
            void remove().then((ok) => {
              if (ok) close();
            })
          }
        >
          {t('app.app.sessionDelete')}
        </button>
      </div>
    </Dialog>
  );
}

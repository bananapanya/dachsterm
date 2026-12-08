import { useEffect, useState } from 'react';
import { Dialog, defaultChoice } from '../../components/Dialog';
import { useTranslation } from '../../lib/i18n';
import { errorText } from '../../lib/ipc';
import { ignore, misplacedApp, moveToApplications, type Misplaced } from './installLocation';

/**
 * Asks once at start to move the macOS app into the Applications folder when it runs from the
 * disk image, the download folder or a second copy. The main window mounts it once.
 */
export function InstallLocationPrompt() {
  const t = useTranslation();
  const [misplaced, setMisplaced] = useState<Misplaced | null>(null);
  const [dontAsk, setDontAsk] = useState(false);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    misplacedApp().then(
      (found) => live && setMisplaced(found),
      // Not knowing where the app runs only means not asking.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  if (!misplaced) return null;
  const later = () => {
    if (dontAsk) ignore(misplaced.source);
    setMisplaced(null);
  };
  const move = () => {
    setMoving(true);
    setError('');
    // On success the app quits and the moved copy starts, so only a failure comes back.
    moveToApplications().then(
      () => setMoving(false),
      (e: unknown) => {
        setMoving(false);
        setError(errorText(e));
      },
    );
  };
  return (
    <Dialog title={t('updates.installLocation.title')} size="small" close={later}>
      <p>{t('updates.installLocation.body')}</p>
      <p className="install-location-source">
        {t('updates.installLocation.source', { path: misplaced.source })}
      </p>
      {misplaced.replaces && (
        <p>
          {misplaced.installedVersion
            ? t('updates.installLocation.replaces', { version: misplaced.installedVersion })
            : t('updates.installLocation.replacesUnknown')}
        </p>
      )}
      <label className="checkbox">
        <input
          type="checkbox"
          checked={dontAsk}
          onChange={(event) => setDontAsk(event.target.checked)}
        />
        {t('updates.installLocation.dontAsk')}
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="form-actions">
        <button onClick={later} disabled={moving}>
          {t('updates.installLocation.later')}
        </button>
        <button ref={defaultChoice} className="primary" onClick={move} disabled={moving}>
          {moving ? t('updates.installLocation.moving') : t('updates.installLocation.move')}
        </button>
      </div>
    </Dialog>
  );
}

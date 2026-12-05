import { useTranslation, type MessageKey } from '../lib/i18n';
import {
  lastWorkStarts,
  saveLastWorkSettings,
  useLastWorkSettings,
  type LastWorkStart,
} from './lastWorkSettings';

const startNames: Record<LastWorkStart, MessageKey> = {
  restore: 'app.lastWork.startRestore',
  ask: 'app.lastWork.startAsk',
  off: 'app.lastWork.startOff',
};

/** Settings → General: what the app does with the last work when it starts (AW.12). */
export function LastWorkStartSettings() {
  const t = useTranslation();
  const settings = useLastWorkSettings();
  return (
    <section className="dialog-section" aria-label={t('app.lastWork.title')}>
      <h3>{t('app.lastWork.title')}</h3>
      <label>
        {t('app.lastWork.start')}
        <select
          value={settings.start}
          onChange={(e) =>
            saveLastWorkSettings({ ...settings, start: e.target.value as LastWorkStart })
          }
        >
          {lastWorkStarts.map((start) => (
            <option key={start} value={start}>
              {t(startNames[start])}
            </option>
          ))}
        </select>
      </label>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={settings.agents}
          disabled={settings.start === 'off'}
          onChange={(e) => saveLastWorkSettings({ ...settings, agents: e.target.checked })}
        />
        {t('app.lastWork.agents')}
      </label>
      <p className="field-help">{t('app.lastWork.help')}</p>
    </section>
  );
}

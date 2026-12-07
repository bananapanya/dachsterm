import { SettingGroup, SettingRow } from '../components/SettingRows';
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
    <SettingGroup title={t('app.lastWork.title')} note={t('app.lastWork.help')}>
      <SettingRow label={t('app.lastWork.start')}>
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
      </SettingRow>
      <SettingRow label={t('app.lastWork.agents')}>
        <input
          type="checkbox"
          className="switch"
          checked={settings.agents}
          disabled={settings.start === 'off'}
          onChange={(e) => saveLastWorkSettings({ ...settings, agents: e.target.checked })}
        />
      </SettingRow>
    </SettingGroup>
  );
}

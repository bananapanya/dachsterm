import { useSyncExternalStore } from 'react';
import { SettingGroup, SettingRow } from '../components/SettingRows';
import { isLocale, languages, locales, setLocale, useLocale, useTranslation } from '../lib/i18n';
import { getUiScale, setUiScale, subscribeUiScale, uiScales } from '../themes/uiScale';
import { LastWorkStartSettings } from './LastWorkStartSettings';

/** Settings → General: how the whole app reads, and what it does when it starts. */
export function GeneralSettings() {
  const t = useTranslation();
  const locale = useLocale();
  const scale = useSyncExternalStore(subscribeUiScale, getUiScale);
  return (
    <>
      <SettingGroup title={t('settings.display')} note={t('settings.displayHelp')}>
        <SettingRow label={t('settings.uiScale')}>
          <select
            value={scale}
            onChange={(event) => {
              const next = uiScales.find((value) => value === Number(event.target.value));
              if (next) setUiScale(next);
            }}
          >
            {uiScales.map((value) => (
              <option key={value} value={value}>
                {value}%
              </option>
            ))}
          </select>
        </SettingRow>
        <SettingRow label={t('settings.language')}>
          <select
            value={locale}
            onChange={(event) => {
              const next = event.target.value;
              if (isLocale(next)) setLocale(next);
            }}
          >
            {locales.map((id) => (
              <option key={id} value={id} lang={id}>
                {languages[id].name}
              </option>
            ))}
          </select>
        </SettingRow>
      </SettingGroup>
      <LastWorkStartSettings />
    </>
  );
}

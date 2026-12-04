import { useState } from 'react';
import { SettingGroup } from '../../components/SettingRows';
import { useTranslation } from '../../lib/i18n';
import { call, desktop, errorText } from '../../lib/ipc';

export const sponsorUrl = 'https://github.com/sponsors/splatoon-git';

/** Settings → 업데이트: where to support development. Nothing in the app depends on it. */
export function SponsorSettings() {
  const t = useTranslation();
  const [error, setError] = useState('');
  const open = () => {
    setError('');
    void call('url_open', { url: sponsorUrl }).catch((e) => setError(errorText(e)));
  };
  return (
    <SettingGroup
      title={t('updates.sponsorSettings.title')}
      note={t('updates.sponsorSettings.note')}
    >
      {/* Not a SettingRow: its <label> would rename the button to the row label. */}
      <div className="setting-row">
        <span>{t('updates.sponsorSettings.page')}</span>
        <button type="button" disabled={!desktop} onClick={open}>
          {t('updates.sponsorSettings.open')}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </SettingGroup>
  );
}

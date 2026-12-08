import { useEffect, useState } from 'react';
import greeting from '../assets/brand/dachs-greeting.webp';
import { SettingGroup } from '../components/SettingRows';
import { loadUpdates, useUpdateStatus } from '../features/updates/updateState';
import { useLocale, useTranslation } from '../lib/i18n';
import { call, desktop, errorText } from '../lib/ipc';
import './aboutSettings.css';

const website = {
  ko: 'https://bananapanya.com/apps/dachsterm/',
  en: 'https://bananapanya.com/en/apps/dachsterm/',
};
const repository = 'bananapanya/dachsterm';
const repositoryUrl = `https://github.com/${repository}`;
const sponsorUrl = 'https://github.com/sponsors/splatoon-git';

/** Settings → 정보: what the app is, its version, where its source and support are, and how to sponsor it. */
export function AboutSettings() {
  const t = useTranslation();
  const locale = useLocale();
  const version = useUpdateStatus()?.current;
  const [error, setError] = useState('');
  useEffect(() => {
    void loadUpdates().catch((e) => setError(errorText(e)));
  }, []);
  const open = (url: string) => {
    setError('');
    void call('url_open', { url }).catch((e) => setError(errorText(e)));
  };
  const links = [
    { label: t('app.aboutSettings.website'), text: 'bananapanya.com', url: website[locale] },
    { label: 'GitHub', text: repository, url: repositoryUrl },
    {
      label: t('app.aboutSettings.contact'),
      text: t('app.aboutSettings.issues'),
      url: `${repositoryUrl}/issues`,
    },
    {
      label: t('app.aboutSettings.license'),
      text: 'Apache License 2.0',
      url: `${repositoryUrl}/blob/main/LICENSE`,
    },
    {
      label: t('app.aboutSettings.openSource'),
      text: t('app.aboutSettings.viewNotices'),
      url: `${repositoryUrl}/blob/main/licenses/THIRD_PARTY_NOTICES.txt`,
    },
    { label: t('app.aboutSettings.sponsor'), text: 'GitHub Sponsors', url: sponsorUrl },
  ];
  return (
    <div className="about-settings">
      <div className="about-product">
        <div>
          <strong className="about-name">DachsTerm</strong>
          <p>{t('welcome.title')}</p>
          {version && (
            <p className="about-version">{t('app.aboutSettings.version', { version })}</p>
          )}
        </div>
        <img src={greeting} alt="" draggable={false} />
      </div>
      <SettingGroup title={t('app.aboutSettings.links')}>
        {links.map(({ label, text, url }) => (
          // Not a SettingRow: its <label> would rename the button to the row label.
          <div className="setting-row" key={url}>
            <span>{label}</span>
            <button
              type="button"
              className="link-button"
              title={url}
              disabled={!desktop}
              onClick={() => open(url)}
            >
              {text}
            </button>
          </div>
        ))}
      </SettingGroup>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

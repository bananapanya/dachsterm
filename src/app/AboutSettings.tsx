import { useEffect, useState } from 'react';
import greeting from '../assets/brand/dachs-greeting.webp';
import { SettingGroup } from '../components/SettingRows';
import { loadUpdates, useUpdateStatus } from '../features/updates/updateState';
import { useLocale, useTranslation } from '../lib/i18n';
import { call, desktop, errorText } from '../lib/ipc';
import { appLinks, repository } from './appLinks';
import './aboutSettings.css';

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
  // The shared order of every app's About links: website, GitHub, contact, sponsor, then what
  // only this app needs.
  const links = [
    {
      label: t('app.aboutSettings.website'),
      text: 'bananapanya.com',
      url: appLinks.website(locale),
    },
    { label: 'GitHub', text: repository, url: appLinks.github },
    {
      label: t('app.aboutSettings.contact'),
      text: t('app.aboutSettings.issues'),
      url: appLinks.issues,
    },
    { label: t('app.aboutSettings.sponsor'), text: 'GitHub Sponsors', url: appLinks.sponsor },
    { label: t('app.aboutSettings.license'), text: 'Apache License 2.0', url: appLinks.license },
    {
      label: t('app.aboutSettings.openSource'),
      text: t('app.aboutSettings.viewNotices'),
      url: appLinks.notices,
    },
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

import { richText, useTranslation } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { desktop, type Profile } from '../lib/ipc';
import { destinationParts } from '../features/sessions/model';
import greeting from '../assets/brand/dachs-greeting.webp';
import { shortcutOf } from './actionCatalog';
import { recentProfiles } from './connectionSections';
import { LastWorkCard } from './LastWorkCard';
import './palette.css';
import './welcome.css';

/** The start screen: the ways in to work, and the connections used last, one click each. */
export function Welcome({
  newConnection,
  openLocal,
  profiles,
  connect,
}: {
  newConnection: () => void;
  openLocal: () => void;
  profiles: Profile[];
  connect: (profile: Profile) => void;
}) {
  const t = useTranslation();
  const recent = recentProfiles(profiles);
  return (
    <section className="welcome">
      <div className="welcome-hero">
        <div className="welcome-copy">
          <h1>{t('welcome.title')}</h1>
          <p>{t('welcome.intro')}</p>
          <div className="welcome-actions">
            <button className="primary" onClick={newConnection}>
              <Icon name="plus" size={16} />
              {t('welcome.new')}
            </button>
            <button onClick={openLocal}>
              <Icon name="terminal" size={16} />
              {t('welcome.local')}
            </button>
          </div>
          <p className="welcome-palette-hint">
            {richText('welcome.paletteHint', { keys: <kbd>{shortcutOf('app.palette')}</kbd> })}
          </p>
        </div>
        <img className="welcome-dachs" src={greeting} alt="" draggable={false} />
      </div>
      <LastWorkCard />
      {recent.length > 0 && (
        <nav className="welcome-recent" aria-label={t('welcome.recent')}>
          <h2>{t('welcome.recent')}</h2>
          {recent.map((p) => {
            const { address, port } = destinationParts(p);
            return (
              <button key={p.id} onClick={() => connect(p)}>
                <Icon name={p.workspace === 'kubernetes' ? 'kube' : 'server'} size={16} />
                <strong>{p.name}</strong>
                <span>{address + port}</span>
              </button>
            );
          })}
        </nav>
      )}
      {!desktop && <small>{t('welcome.desktop')}</small>}
    </section>
  );
}

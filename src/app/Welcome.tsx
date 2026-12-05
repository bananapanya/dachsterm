import { richText, useTranslation } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { desktop } from '../lib/ipc';
import greeting from '../assets/brand/dachs-greeting.webp';
import { shortcutOf } from './actionCatalog';
import { LastWorkCard } from './LastWorkCard';
import './palette.css';

export function Welcome({
  newConnection,
  openLocal,
  showRecent,
}: {
  newConnection: () => void;
  openLocal: () => void;
  showRecent: () => void;
}) {
  const t = useTranslation();
  return (
    <section className="welcome">
      <div className="welcome-topline">
        <span>WORKSPACE / OVERVIEW</span>
        <span>{t('welcome.workspace')}</span>
      </div>
      <div className="welcome-hero">
        <div className="welcome-copy">
          <span className="eyebrow">A LITTLE COMPANION. A BETTER WORKFLOW.</span>
          <h1>{t('welcome.title')}</h1>
          <p>
            {t('welcome.intro')}
            <br />
            {t('welcome.introNext')}
          </p>
          <button className="primary" onClick={newConnection}>
            <Icon name="plus" size={17} />
            {t('welcome.new')}
          </button>
          <p className="welcome-palette-hint">
            {richText('welcome.paletteHint', { keys: <kbd>{shortcutOf('app.palette')}</kbd> })}
          </p>
        </div>
        <img className="welcome-dachs" src={greeting} alt="" draggable={false} />
      </div>
      <LastWorkCard />
      <div className="welcome-section-title">
        <h2>{t('welcome.quick')}</h2>
        <span>{t('welcome.tools')}</span>
      </div>
      <div className="quick-actions">
        <button onClick={newConnection}>
          <Icon name="server" size={23} />
          <strong>{t('welcome.connect')}</strong>
          <span>{t('welcome.register')}</span>
          <Icon name="arrow" size={16} />
        </button>
        <button onClick={openLocal}>
          <Icon name="terminal" size={23} />
          <strong>{t('welcome.local')}</strong>
          <span>{t('welcome.shells')}</span>
          <Icon name="arrow" size={16} />
        </button>
        <button onClick={showRecent}>
          <Icon name="activity" size={23} />
          <strong>{t('welcome.recent')}</strong>
          <span>{t('welcome.find')}</span>
          <Icon name="arrow" size={16} />
        </button>
      </div>
      <div className="welcome-section-title">
        <h2>{t('welcome.workflow')}</h2>
        <span>{t('welcome.protocols')}</span>
      </div>
      <div className="workflow-note">
        <span className="step-number">01</span>
        <div>
          <strong>{t('welcome.addServer')}</strong>
          <p>{t('welcome.saveHost')}</p>
        </div>
        <Icon name="chevron" size={18} />
      </div>
      <div className="workflow-note">
        <span className="step-number">02</span>
        <div>
          <strong>{t('welcome.split')}</strong>
          <p>{t('welcome.panes')}</p>
        </div>
        <Icon name="chevron" size={18} />
      </div>
      <small>{desktop ? t('welcome.methods') : t('welcome.desktop')}</small>
    </section>
  );
}

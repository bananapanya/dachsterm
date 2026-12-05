import { Icon } from '../components/Icon';
import { useTranslation } from '../lib/i18n';
import { useLastWorkOffer } from './lastWorkOffer';
import './lastWork.css';

/** The start screen's offer to open the last work again (AW.12), shown only while there is one. */
export function LastWorkCard() {
  const t = useTranslation();
  const offer = useLastWorkOffer();
  if (!offer) return null;
  return (
    <section className="last-work-card" aria-label={t('app.lastWork.title')}>
      <Icon name="activity" size={20} />
      <div>
        <strong>{t('app.lastWork.title')}</strong>
        <p>{t('app.lastWork.description')}</p>
        {offer.stalled && <p role="status">{t('app.lastWork.stalled')}</p>}
        {offer.problem && <p role="alert">{t('app.lastWork.failed', { reason: offer.problem })}</p>}
      </div>
      {offer.open && (
        <button className="primary" onClick={offer.open}>
          {t('app.lastWork.restore', { tabs: offer.tabs, agents: offer.agents })}
        </button>
      )}
      <button onClick={offer.dismiss}>{t('app.lastWork.dismiss')}</button>
    </section>
  );
}

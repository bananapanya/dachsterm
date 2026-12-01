import { useTranslation } from '../lib/i18n';
import './endedCard.css';

/** Shown over a pane whose connection has ended, with the two ways forward. */
export function EndedCard({
  message,
  reconnect,
  close,
}: {
  message: string;
  reconnect: () => void;
  close?: () => void;
}) {
  const t = useTranslation();
  return (
    <div className="ended-card" role="group" aria-label={t('ssh.ended')}>
      <p>{message}</p>
      <div className="form-actions">
        {close && <button onClick={close}>{t('ssh.closeTab')}</button>}
        <button className="primary" onClick={reconnect}>
          {t('ssh.reconnect')}
        </button>
      </div>
    </div>
  );
}

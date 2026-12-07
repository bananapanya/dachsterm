import { useTranslation } from '../lib/i18n';
import './endedCard.css';

/** Shown over a pane whose connection has ended, with the two ways forward. */
export function EndedCard({
  message,
  reconnect,
  close,
  edit,
  failed = false,
}: {
  message: string;
  reconnect: () => void;
  close?: () => void;
  /** Opens the saved connection's settings. */
  edit?: () => void;
  /** It never opened: there is no output to keep in view, so the card starts the pane. */
  failed?: boolean;
}) {
  const t = useTranslation();
  return (
    <div
      className={`ended-card ${failed ? 'failed' : ''}`}
      role="group"
      aria-label={t('ssh.ended')}
    >
      <p>{message}</p>
      <div className="form-actions">
        {close && <button onClick={close}>{t('ssh.closeTab')}</button>}
        {failed && edit && <button onClick={edit}>{t('ssh.editConnection')}</button>}
        <button className="primary" onClick={reconnect}>
          {t('ssh.reconnect')}
        </button>
      </div>
    </div>
  );
}

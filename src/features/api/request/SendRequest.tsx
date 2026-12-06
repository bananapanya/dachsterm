import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';

export function SendRequest({
  running,
  ready,
  send,
  cancel,
  copy,
  measure,
}: {
  running: boolean;
  ready: boolean;
  send: (file?: boolean) => void;
  cancel: () => void;
  copy: () => void;
  measure?: () => void;
}) {
  const t = useTranslation();
  const [menu, setMenu] = useState(false);
  const sendMenu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (e: PointerEvent) => {
      if (!sendMenu.current?.contains(e.target as Node)) setMenu(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false);
    };
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('keydown', key);
    };
  }, [menu]);
  return (
    <div className="api-send" ref={sendMenu}>
      {running ? (
        <button onClick={() => void cancel()}>{t('common.cancel')}</button>
      ) : (
        <button disabled={!ready} className="primary" onClick={() => void send()}>
          {t('api.request.send')}
        </button>
      )}
      <button
        aria-label={t('api.request.sendOptions')}
        aria-expanded={menu}
        aria-haspopup="menu"
        disabled={running}
        onClick={() => setMenu((v) => !v)}
      >
        <Icon name="chevron" size={14} />
      </button>
      {menu && (
        <div className="api-send-menu" role="menu">
          {measure && (
            <button
              role="menuitem"
              onClick={() => {
                setMenu(false);
                measure();
              }}
            >
              {t('api.measure.openRequest')}
            </button>
          )}
          <button
            role="menuitem"
            onClick={() => {
              setMenu(false);
              copy();
            }}
          >
            {t('api.copyCurl')}
          </button>
          <button
            role="menuitem"
            disabled={!ready}
            onClick={() => {
              setMenu(false);
              void send(true);
            }}
          >
            {t('api.request.sendToFile')}
          </button>
        </div>
      )}
    </div>
  );
}

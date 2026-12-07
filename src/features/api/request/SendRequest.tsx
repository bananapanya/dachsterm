import { useState } from 'react';
import { ContextMenu, anchorBelow, type MenuPoint } from '../../../components/ContextMenu';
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
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  return (
    <div className="api-send">
      {running ? (
        <button onClick={() => void cancel()}>{t('common.cancel')}</button>
      ) : (
        <button disabled={!ready} className="primary" onClick={() => void send()}>
          {t('api.request.send')}
        </button>
      )}
      <button
        aria-label={t('api.request.sendOptions')}
        aria-expanded={!!menu}
        aria-haspopup="menu"
        disabled={running}
        onClick={(e) => setMenu(anchorBelow(e.currentTarget))}
      >
        <Icon name="chevron" size={14} />
      </button>
      {menu && (
        <ContextMenu
          at={menu}
          label={t('api.request.sendOptions')}
          close={() => setMenu(null)}
          items={[
            ...(measure ? [{ label: t('api.measure.openRequest'), run: measure }] : []),
            { label: t('api.copyCurl'), run: copy },
            { label: t('api.request.sendToFile'), disabled: !ready, run: () => send(true) },
          ]}
        />
      )}
    </div>
  );
}

import { useEffect, useEffectEvent, useState } from 'react';
import { ContextMenu, anchorBelow, type MenuPoint } from '../../../components/ContextMenu';
import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { dragRequest, tabFolderActions } from '../collections/requestFolderDrag';
import type { RequestFolder } from '../collections/requestFolder';

export function SaveRequestButton({
  tabKey,
  draft,
  disabled,
  save,
  choose,
  busy,
}: {
  tabKey?: string;
  draft: boolean;
  disabled: boolean;
  save: (folder?: RequestFolder) => void;
  choose?: () => void;
  busy: boolean;
}) {
  const t = useTranslation();
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const archive = useEffectEvent((folder: RequestFolder) => save(folder));
  useEffect(() => {
    if (!tabKey || !draft || disabled) return;
    tabFolderActions.set(tabKey, (folder) => archive(folder));
    return () => {
      tabFolderActions.delete(tabKey);
    };
  }, [tabKey, draft, disabled]);
  return (
    <div className="api-send api-save">
      <button
        type="button"
        title={t(draft ? 'api.dragToFolder' : 'common.save')}
        disabled={disabled}
        onPointerDown={draft ? (e) => dragRequest(e, save) : undefined}
        onClick={() => save()}
      >
        {t('common.save')}
      </button>
      {choose && (
        <button
          type="button"
          aria-label={t('api.saveOptions')}
          title={t('api.saveOptions')}
          aria-haspopup="menu"
          aria-expanded={!!menu}
          disabled={busy}
          onClick={(e) => setMenu(anchorBelow(e.currentTarget))}
        >
          <Icon name="chevron" size={13} />
        </button>
      )}
      {menu && choose && (
        <ContextMenu
          at={menu}
          close={() => setMenu(null)}
          label={t('api.saveOptions')}
          items={[{ label: t('api.saveAsAction'), run: choose }]}
        />
      )}
    </div>
  );
}

import { useEffect, useEffectEvent } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { dragRequest, tabFolderActions } from '../collections/requestFolderDrag';
import type { RequestFolder } from '../collections/requestFolder';

export function SaveRequestButton({
  tabKey,
  draft,
  disabled,
  save,
}: {
  tabKey?: string;
  draft: boolean;
  disabled: boolean;
  save: (folder?: RequestFolder) => void;
}) {
  const t = useTranslation();
  const archive = useEffectEvent((folder: RequestFolder) => save(folder));
  useEffect(() => {
    if (!tabKey || !draft || disabled) return;
    tabFolderActions.set(tabKey, (folder) => archive(folder));
    return () => {
      tabFolderActions.delete(tabKey);
    };
  }, [tabKey, draft, disabled]);
  return (
    <button
      type="button"
      title={t(draft ? 'api.dragToFolder' : 'common.save')}
      disabled={disabled}
      onPointerDown={draft ? (e) => dragRequest(e, save) : undefined}
      onClick={() => save()}
    >
      {t(draft ? 'api.saveToFolder' : 'common.save')}
    </button>
  );
}

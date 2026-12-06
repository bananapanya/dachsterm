import { useTranslation } from '../../../lib/i18n';
import { Icon } from '../../../components/Icon';
import { anchorBelow, type MenuPoint } from '../../../components/ContextMenu';

export type ApiSidebarView = 'collections' | 'history';
export function CollectionToolbar({ add, refresh }: { add(at: MenuPoint): void; refresh(): void }) {
  const t = useTranslation();
  return (
    <header className="api-toolbar">
      <strong>{t('api.collections')}</strong>
      <button
        type="button"
        aria-haspopup="menu"
        title={t('api.addCollection')}
        aria-label={t('api.addCollection')}
        onClick={(event) => add(anchorBelow(event.currentTarget))}
      >
        <Icon name="plus" size={16} />
      </button>
      <button
        type="button"
        title={t('common.refresh')}
        aria-label={t('common.refresh')}
        onClick={refresh}
      >
        <Icon name="refresh" size={15} />
      </button>
    </header>
  );
}
export function SidebarActions({
  newRequest,
  measure,
  importFile,
  view,
  choose,
}: {
  newRequest(): void;
  measure(): void;
  importFile(): void;
  view: ApiSidebarView;
  choose(view: ApiSidebarView): void;
}) {
  const t = useTranslation();
  return (
    <>
      <div className="api-sidebar-actions">
        <button type="button" className="primary" onClick={newRequest}>
          <Icon name="plus" size={15} />
          {t('api.newDraft')}
        </button>
        <button type="button" onClick={importFile}>
          <Icon name="download" size={15} />
          {t('api.exchange.import')}
        </button>
        <button type="button" onClick={measure}>
          <Icon name="activity" size={15} />
          {t('api.load.serverMeasurement')}
        </button>
      </div>
      <div role="group" aria-label={t('api.sidebarViews')} className="api-sidebar-views">
        {(['collections', 'history'] as const).map((id) => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => choose(id)}>
            <Icon name={id === 'history' ? 'clock' : 'folder'} size={14} />
            {t(id === 'history' ? 'api.history' : 'api.collections')}
          </button>
        ))}
      </div>
    </>
  );
}

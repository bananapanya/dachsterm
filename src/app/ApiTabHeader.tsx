import type { ApiRequestLocation } from '../features/api/collections/model';
import { tr } from '../lib/i18n';
import { PlainTab } from './GroupTabBar';

type Props = {
  entry: ApiRequestLocation & { dirty: boolean; production?: string | null };
  tabKey: string;
  active: boolean;
  preview?: boolean;
  pin?: () => void;
  select: () => void;
  close: () => void;
};
export function ApiTabHeader({ entry, tabKey, active, preview, pin, select, close }: Props) {
  const title = `${entry.method ?? ''} ${entry.name}`.trim();
  const location = [entry.root.replaceAll('\\', '/').replace(/\/$/, ''), entry.path]
    .filter(Boolean)
    .join('/');
  const safeHint = (text: string) => text.split(/[?#]/, 1)[0].replace(/(:\/\/)[^/\s]+@/g, '$1');
  const hint = [
    safeHint(title),
    !entry.path && !entry.documentKind ? tr('api.tab.draft') : safeHint(location),
    preview && tr('api.tab.preview'),
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <PlainTab
      tabKey={tabKey}
      title={title}
      hint={hint}
      italic={preview}
      onDoubleClick={pin}
      displayTitle={
        !entry.documentKind && entry.method ? (
          <>
            <span className="api-method" data-method={entry.method}>
              {entry.method}
            </span>
            <span className="workspace-tab-title">{entry.name}</span>
          </>
        ) : undefined
      }
      active={active}
      dirty={entry.dirty}
      badge={
        entry.production && (
          <span className="api-production" title={tr('api.vars.production')}>
            {' '}
            ⚠ {entry.production}
          </span>
        )
      }
      select={select}
      close={close}
    />
  );
}

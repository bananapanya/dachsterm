import type { ApiRequestLocation } from '../features/api/collections/model';
import { tr } from '../lib/i18n';
import { PlainTab } from './GroupTabBar';

type Props = {
  entry: ApiRequestLocation & { dirty: boolean; production?: string | null };
  tabKey: string;
  active: boolean;
  select: () => void;
  close: () => void;
};
export function ApiTabHeader({ entry, tabKey, active, select, close }: Props) {
  return (
    <PlainTab
      tabKey={tabKey}
      title={`${entry.method ?? ''} ${entry.name}`.trim()}
      hint={entry.name}
      displayTitle={
        !entry.documentKind && entry.method ? (
          <>
            <span className="api-method" data-method={entry.method}>
              {entry.method}
            </span>
            <span className="api-workspace-tab-name">{entry.name}</span>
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

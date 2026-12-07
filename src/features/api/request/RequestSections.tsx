import { useTranslation } from '../../../lib/i18n';
import type { RequestData } from './model';
import { ApiTabLabel, revealFocusedTab } from '../ApiTabLabel';
import { sections, type Section } from './RequestFields';

export function RequestSections({
  id,
  section,
  setSection,
  draft,
}: {
  id: string;
  section: Section;
  setSection: (key: Section) => void;
  draft: RequestData;
}) {
  const t = useTranslation();
  const hasContent = (key: Section) => {
    switch (key) {
      case 'auth':
        return draft.auth && !['none', 'inherit'].includes(draft.auth.type);
      case 'body':
        return draft.body && draft.body.type !== 'none';
      case 'checks':
        return !!draft.checks?.length;
      case 'settings':
        return Object.keys(draft.settings ?? {}).some(
          (k) => k !== 'origin' || !!draft.settings?.origin,
        );
      case 'variables':
        return !!(draft.variables?.length || draft.extract?.length || draft.preRequest?.length);
      default:
        return false;
    }
  };
  return (
    <nav
      onFocus={revealFocusedTab}
      className="api-section-tabs"
      role="tablist"
      aria-label={t('api.request.request')}
    >
      {sections.map((k) => (
        <button
          role="tab"
          aria-selected={section === k}
          aria-controls={id + '-fields'}
          id={id + '-' + k}
          key={k}
          onClick={() => setSection(k)}
        >
          <ApiTabLabel>
            {(k === 'body' && draft.soap ? t('api.soap.envelope') : t(`api.request.${k}`)) +
              (k === 'headers' && draft.headers?.length ? ' (' + draft.headers.length + ')' : '')}
          </ApiTabLabel>
          {hasContent(k) && (
            <span className="api-section-dot" data-active={k === section} aria-hidden="true" />
          )}
        </button>
      ))}
    </nav>
  );
}

import { useEffect, useRef } from 'react';
import { useTranslation } from '../../../lib/i18n';

type View = 'setup' | 'results';
export function MeasurementTabs({
  view,
  setView,
  prefix,
}: {
  view: View;
  setView: (view: View) => void;
  prefix: string;
}) {
  const t = useTranslation();
  const setupTab = useRef<HTMLButtonElement>(null);
  const resultsTab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (view === 'results') resultsTab.current?.focus({ preventScroll: true });
  }, [view]);
  return (
    <div
      role="tablist"
      aria-label={t('api.measure.viewGroup')}
      onKeyDown={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const next =
          e.key === 'Home'
            ? 'setup'
            : e.key === 'End'
              ? 'results'
              : view === 'setup'
                ? 'results'
                : 'setup';
        setView(next);
        (next === 'setup' ? setupTab : resultsTab).current?.focus();
      }}
    >
      {(['setup', 'results'] as const).map((name) => (
        <button
          type="button"
          role="tab"
          key={name}
          ref={name === 'setup' ? setupTab : resultsTab}
          id={prefix + name + '-tab'}
          aria-controls={prefix + name}
          aria-selected={view === name}
          tabIndex={view === name ? 0 : -1}
          onClick={() => setView(name)}
        >
          {t(name === 'setup' ? 'api.measure.setupView' : 'api.measure.results')}
        </button>
      ))}
    </div>
  );
}

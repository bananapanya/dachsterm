import { useEffect, useRef } from 'react';
import { useTranslation } from '../../../lib/i18n';

const views = ['setup', 'results', 'history'] as const;
export type MeasurementView = (typeof views)[number];
const labels = {
  setup: 'api.measure.setupView',
  results: 'api.load.live',
  history: 'api.load.history',
} as const;
export function MeasurementTabs({
  view,
  setView,
  prefix,
}: {
  view: MeasurementView;
  setView: (view: MeasurementView) => void;
  prefix: string;
}) {
  const t = useTranslation();
  const list = useRef<HTMLDivElement>(null);
  const previous = useRef(view);
  useEffect(() => {
    if (view !== previous.current)
      list.current
        ?.querySelector<HTMLElement>('[aria-selected="true"]')
        ?.focus({ preventScroll: true });
    previous.current = view;
  }, [view]);
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={t('api.measure.viewGroup')}
      onKeyDown={(event) => {
        const i = views.indexOf(view);
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? 2
              : event.key === 'ArrowRight'
                ? (i + 1) % 3
                : event.key === 'ArrowLeft'
                  ? (i + 2) % 3
                  : -1;
        if (next < 0) return;
        event.preventDefault();
        setView(views[next]);
      }}
    >
      {views.map((name) => (
        <button
          type="button"
          role="tab"
          key={name}
          id={prefix + name + '-tab'}
          aria-controls={prefix + name}
          aria-selected={view === name}
          tabIndex={view === name ? 0 : -1}
          onClick={() => setView(name)}
        >
          {t(labels[name])}
        </button>
      ))}
    </div>
  );
}

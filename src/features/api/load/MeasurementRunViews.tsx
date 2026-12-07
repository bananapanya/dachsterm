import { useTranslation } from '../../../lib/i18n';
import type { ServerRun } from './serverRun';
import { ServerMeasurementResults } from './ServerMeasurementResults';
import type { MeasurementView } from './MeasurementTabs';
import { HttpMeasurementHistory } from './HttpMeasurementHistory';

export function MeasurementRunViews({
  run,
  archived,
  setArchived,
  view,
  setView,
  prefix,
}: {
  run: ServerRun | null;
  archived: ServerRun[];
  setArchived: (runs: ServerRun[]) => void;
  view: MeasurementView;
  setView: (view: MeasurementView) => void;
  prefix: string;
}) {
  const shown = archived[0] ?? run;
  const busy = run?.phase === 'running' || run?.phase === 'stopping';
  const t = useTranslation();
  return (
    <>
      <div
        role="tabpanel"
        id={prefix + 'results'}
        aria-labelledby={prefix + 'results-tab'}
        hidden={view !== 'results'}
      >
        {!!archived.length && (
          <div className="api-measure-record-nav">
            <strong>
              {archived.length > 1
                ? t('api.load.compareRuns', { count: archived.length })
                : t('api.load.history')}
            </strong>
            <button type="button" onClick={() => setView('history')}>
              {t('api.load.returnHistory')}
            </button>
            {run && (
              <button type="button" onClick={() => setArchived([])}>
                {t(busy ? 'api.load.showCurrent' : 'api.load.currentResult')}
              </button>
            )}
          </div>
        )}
        {shown ? (
          <ServerMeasurementResults
            key={shown.id + (archived.length ? '-saved' : '')}
            run={shown}
            comparisons={archived.slice(1)}
          />
        ) : (
          <p className="api-measure-note">{t('api.load.awaitRun')}</p>
        )}
      </div>
      <div
        role="tabpanel"
        id={prefix + 'history'}
        aria-labelledby={prefix + 'history-tab'}
        hidden={view !== 'history'}
      >
        <HttpMeasurementHistory
          active={view === 'history'}
          open={(items) => {
            setArchived(items);
            setView('results');
          }}
        />
      </div>
    </>
  );
}

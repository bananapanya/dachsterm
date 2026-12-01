import { tr } from '../../lib/i18n';
import { conclusionText, hopDevice, hopNote, hopTime, methodNote } from './routeTrace';
import type { Source } from './sourceLink';
import { useRouteTrace } from './useRouteTrace';

const sameSource = (a: Source, b: Source | null) => JSON.stringify(a) === JSON.stringify(b);

/** Inside the expanded result, and only runs when asked. */
export function RouteTraceSection({
  checkedFrom,
  source,
  host,
  port,
}: {
  checkedFrom: Source;
  source: Source | null;
  host: string;
  port: number;
}) {
  const { state, error, start, stop } = useRouteTrace();
  const usable = sameSource(checkedFrom, source);
  return (
    <div className="service-trace">
      <div className="service-trace-head">
        <span>{tr('tools.routeTraceSection.pathTracing')}</span>
        <button
          type="button"
          disabled={!state.running && !usable}
          onClick={() => (state.running ? stop() : void start(checkedFrom, host, port))}
        >
          {state.running ? tr('common.cancel') : tr('tools.routeTraceSection.run')}
        </button>
      </div>
      {!usable && !state.running && (
        <p className="tool-pending">
          {tr('tools.routeTraceSection.originHasChangedPleaseRecheck')}
        </p>
      )}
      {error && (
        <p className="tool-error" role="alert">
          {error}
        </p>
      )}
      {state.method && <p className="tool-note">{methodNote[state.method]}</p>}
      {state.hops.length > 0 && (
        <table className="tool-results">
          <thead>
            <tr>
              <th>{tr('tools.routeTraceSection.hop')}</th>
              <th>{tr('tools.routeTraceSection.device')}</th>
              <th>{tr('tools.routeTraceSection.time')}</th>
              <th>{tr('tools.routeTraceSection.note')}</th>
            </tr>
          </thead>
          <tbody>
            {state.hops.map((hop) => (
              <tr key={hop.hop}>
                <td>{hop.hop}</td>
                <td>{hopDevice(hop)}</td>
                <td>{hopTime(hop)}</td>
                <td className="tool-note">{hopNote(hop)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {state.running && <p className="tool-pending">{tr('tools.routeTraceSection.tracing')}</p>}
      {state.cancelled && <p className="tool-pending">{tr('tools.routeTraceSection.cancelled')}</p>}
      {state.conclusion && (
        <p className="service-conclusion" role="status">
          {conclusionText(state.conclusion)}
        </p>
      )}
      {state.note && <p className="tool-notice">{state.note}</p>}
    </div>
  );
}

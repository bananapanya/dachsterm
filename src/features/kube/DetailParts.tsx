import { tr } from '../../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { call, errorText } from '../../lib/ipc';
import type { PodEvent } from './detailTypes';
import { filterLines, formatTime } from './podPanel';

/** The events tab of a pod's, a workload's and a node's panel. */
export function EventList({
  items,
  loading,
  note,
}: {
  items: PodEvent[];
  loading: boolean;
  note: string;
}) {
  return (
    <div className="kube-info">
      {loading && <p className="kube-panel-note">{tr('kube.podInfoViews.readingEvent')}</p>}
      {note && <p className="kube-panel-note">{note}</p>}
      {!loading && !note && items.length === 0 && (
        <p className="kube-panel-note">{tr('kube.podInfoViews.noEventsEventsAreRetained')}</p>
      )}
      {items.length > 0 && (
        <table className="kube-table">
          <thead>
            <tr>
              <th>{tr('kube.podInfoViews.time')}</th>
              <th>{tr('kube.podInfoViews.type')}</th>
              <th>{tr('kube.podInfoViews.reason')}</th>
              <th>{tr('kube.podInfoViews.count')}</th>
              <th>{tr('kube.podInfoViews.message')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((event, at) => (
              <tr
                key={`${event.time}-${at}`}
                className={event.eventType === 'Warning' ? 'warn' : ''}
              >
                <td>{formatTime(event.time)}</td>
                <td>{event.eventType}</td>
                <td>{event.reason}</td>
                <td>{event.count || ''}</td>
                <td className="kube-wrap">{event.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Read-only and held in memory only: the text can contain values from environment variables. */
export function YamlText({
  text,
  loading,
  note,
}: {
  text: string;
  loading: boolean;
  note: string;
}) {
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState('');
  const body = useRef<HTMLPreElement>(null);
  const shown = query ? filterLines(text, query).join('\n') : text;
  useEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [query]);
  return (
    <div className="kube-log-view">
      <div className="kube-panel-tools">
        <input
          type="search"
          aria-label={tr('kube.podInfoViews.yamlSearch')}
          placeholder={tr('kube.podInfoViews.yamlLineSearch')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          disabled={!text}
          onClick={() =>
            void call('clipboard_write_text', { text }).then(
              () => setCopied(tr('kube.podInfoViews.copied')),
              (e: unknown) => setCopied(errorText(e)),
            )
          }
        >
          {tr('common.copy')}
        </button>
        {copied && <span className="kube-panel-note">{copied}</span>}
      </div>
      {note && <p className="kube-panel-note">{note}</p>}
      {loading && <p className="kube-panel-note">{tr('kube.podInfoViews.readingYaml')}</p>}
      <pre ref={body} className="kube-log" tabIndex={0} aria-label="YAML">
        {shown}
      </pre>
    </div>
  );
}

import { tr } from '../../lib/i18n';
import { useState } from 'react';
import { anchorBelow, ContextMenu, type MenuRequest } from '../../components/ContextMenu';
import { call, type KubeSettings } from '../../lib/ipc';
import { causeDraft } from './agentDraft';
import type { PodLogs, PodOverview, PodRef } from './detailTypes';
import { causeContainer, causeRows, formatTime, importantEvents } from './podPanel';
import { stateNote } from './polling';
import { useAgentAsk } from './useAgentAsk';
import { detailNote, readDetail, useKubeRead } from './useKubeRead';

const CAUSE_TAIL = 100;
const CAUSE_EVENTS = 10;

/** One screen that answers why: the reason and exit code, the events, and the last logs. */
export function PodCauseView({
  connectionId,
  kube,
  target,
  overview,
  tick,
  session,
}: {
  connectionId: string;
  kube: KubeSettings;
  target: PodRef;
  overview: PodOverview;
  tick: number;
  /** The saved session the cluster is reached through, for asking an agent about the pod. */
  session: string;
}) {
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const ask = useAgentAsk(session);
  const container = causeContainer(overview);
  const events = useKubeRead(
    () => readDetail(connectionId, kube, target, 'events'),
    `${target.namespace}/${target.name}/${tick}`,
  );
  const logs = useKubeRead(
    () =>
      container
        ? call<PodLogs>('kube_logs', {
            id: connectionId,
            kube,
            target: { namespace: target.namespace, pod: target.name },
            container,
            tail: CAUSE_TAIL,
            previous: true,
          })
        : Promise.resolve(null),
    `${target.namespace}/${target.name}/${container}/${tick}`,
  );
  const rows = causeRows(overview);
  const eventItems = events.data?.data?.kind === 'events' ? events.data.data.items : [];
  const eventNote = detailNote(events.data, events.error);
  const logNote =
    logs.error || (logs.data && logs.data.state.kind !== 'ready' ? stateNote(logs.data.state) : '');
  // What is on screen now goes into the draft; a part still loading is left out.
  const askAbout = () =>
    ask?.(
      causeDraft({
        context: kube.context,
        overview,
        events: events.loading ? null : { items: eventItems, note: eventNote },
        log:
          logs.data && !logNote
            ? { container, previous: logs.data.previous, text: logs.data.text }
            : null,
      }),
    );
  return (
    <div
      className="kube-cause"
      onContextMenu={(event) => {
        if (!ask) return;
        event.preventDefault();
        // The menu key gives no pointer position.
        const keyed = !event.clientX && !event.clientY;
        setMenu({
          at: keyed ? anchorBelow(event.target as Element) : { x: event.clientX, y: event.clientY },
          items: [{ label: tr('kube.useAgentAsk.askTheAgent'), run: askAbout }],
        });
      }}
    >
      <h3>{tr('kube.podCauseView.reason')}</h3>
      {overview.reason && (
        <p>
          <strong>{overview.reason}</strong> {overview.message}
        </p>
      )}
      {rows.length === 0 && !overview.reason && (
        <p className="kube-panel-note">{tr('kube.podCauseView.noIssues')}</p>
      )}
      {rows.length > 0 && (
        <table className="kube-table">
          <thead>
            <tr>
              <th>{tr('kube.podCauseView.container')}</th>
              <th>{tr('kube.podCauseView.now')}</th>
              <th>{tr('kube.podCauseView.lastExit')}</th>
              <th>{tr('kube.podCauseView.exitCode')}</th>
              <th>{tr('kube.podCauseView.time')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.container} title={row.message || undefined}>
                <td>{row.container}</td>
                <td>{row.current}</td>
                <td>{row.reason}</td>
                <td>{row.exitCode ?? ''}</td>
                <td>{row.time ? formatTime(row.time) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3>{tr('kube.podCauseView.relatedEvents')}</h3>
      {events.loading && <p className="kube-panel-note">{tr('kube.podCauseView.readingEvent')}</p>}
      {eventNote && <p className="kube-panel-note">{eventNote}</p>}
      {!events.loading && !eventNote && eventItems.length === 0 && (
        <p className="kube-panel-note">{tr('kube.podCauseView.noEventsEventsAreRetained')}</p>
      )}
      <ul className="kube-cause-events">
        {importantEvents(eventItems, CAUSE_EVENTS).map((event, at) => (
          <li key={`${event.time}-${at}`}>
            <time>{formatTime(event.time)}</time> <strong>{event.reason}</strong> {event.message}
          </li>
        ))}
      </ul>
      <h3>
        {logs.data?.previous === false
          ? tr('kube.podCauseView.currentLog')
          : tr('kube.podCauseView.previousInstanceLog')}{' '}
        · {container}
      </h3>
      <div className="kube-panel-note" role="status">
        {logs.loading && tr('kube.podCauseView.readingLog')}
        {logNote}
        {logs.data?.previousMissing &&
          tr('kube.podCauseView.noPreviousInstanceAvailableDisplaying')}
      </div>
      <pre
        className="kube-log kube-cause-log"
        tabIndex={0}
        aria-label={tr('kube.podCauseView.failureCauseLog')}
      >
        {logs.data?.text ?? ''}
      </pre>
      {menu && (
        <ContextMenu
          label={tr('kube.podCauseView.causeMenu')}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
    </div>
  );
}

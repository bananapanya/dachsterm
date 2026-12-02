import { tr } from '../../lib/i18n';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { anchorBelow, ContextMenu, type MenuRequest } from '../../components/ContextMenu';
import { call, type KubeSettings } from '../../lib/ipc';
import { logDraft } from './agentDraft';
import type { PodLogs, PodOverview, PodRef } from './detailTypes';
import { levelOf } from './logBoardModel';
import { chooseContainer, filterLines, rememberContainer } from './podPanel';
import type { PodTerminalRequest } from './podShell';
import { shellTitle } from './podShell';
import { stateNote } from './polling';
import { pickedLines, useAgentAsk } from './useAgentAsk';
import { useKubeRead } from './useKubeRead';

const PANEL_TAIL = 500;
const FOLLOW_TAIL = 500;

/** Plain text, read on demand: following a log as it grows is the terminal tab's job. */
export function PodLogsView({
  connectionId,
  kube,
  target,
  overview,
  session,
  tick,
  openTerminal,
  watchPod,
}: {
  connectionId: string;
  kube: KubeSettings;
  target: PodRef;
  overview: PodOverview | null;
  session: string;
  tick: number;
  openTerminal: (request: PodTerminalRequest) => void;
  watchPod?: (pod: PodRef) => void;
}) {
  const names = overview?.containers.map((c) => c.name) ?? [];
  const [picked, setPicked] = useState('');
  const [previous, setPrevious] = useState(false);
  const [query, setQuery] = useState('');
  const body = useRef<HTMLPreElement>(null);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const ask = useAgentAsk(session);
  const container =
    picked && names.includes(picked)
      ? picked
      : overview
        ? (chooseContainer(overview, session) ?? names[0] ?? '')
        : '';
  const key = `${target.namespace}/${target.name}/${container}/${previous}/${tick}`;
  const logs = useKubeRead(
    () =>
      container
        ? call<PodLogs>('kube_logs', {
            id: connectionId,
            kube,
            target: { namespace: target.namespace, pod: target.name },
            container,
            tail: PANEL_TAIL,
            previous,
          })
        : Promise.resolve(null),
    key,
  );
  const text = logs.data?.text ?? '';
  const lines = useMemo(() => filterLines(text, query), [text, query]);
  const total = useMemo(() => filterLines(text, '').length, [text]);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [text, query]);
  const failed =
    logs.error || (logs.data && logs.data.state.kind !== 'ready' ? stateNote(logs.data.state) : '');
  const empty = !failed && !logs.loading && lines.length === 0;
  return (
    <div className="kube-log-view">
      <div className="kube-panel-tools">
        {names.length > 1 && (
          <select
            aria-label={tr('kube.podLogsView.container')}
            value={container}
            onChange={(event) => {
              const name = event.target.value;
              setPicked(name);
              if (overview) rememberContainer(session, overview, name);
            }}
          >
            {names.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
        <label className="kube-tree-problems">
          <input
            type="checkbox"
            checked={previous}
            onChange={(event) => setPrevious(event.target.checked)}
          />
          {tr('kube.podLogsView.previousInstance')}
        </label>
        <input
          type="search"
          aria-label={tr('kube.podLogsView.logFilter')}
          placeholder={tr('kube.podLogsView.keywordFilterSpaceIsAnd')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          disabled={!container}
          title={tr('kube.podLogsView.followsInRealTimeIn')}
          onClick={() =>
            openTerminal({
              launch: {
                kind: 'podLogs',
                connection: connectionId,
                kube,
                namespace: target.namespace,
                pod: target.name,
                container,
                tail: FOLLOW_TAIL,
              },
              title: tr('kube.podLogsView.logs', { value1: shellTitle(kube.context, target.name) }),
              pod: target,
              overview,
            })
          }
        >
          {tr('kube.podLogsView.follow')}
        </button>
        {watchPod && (
          <button
            title={tr('kube.podLogsView.viewsMultiplePodsSideBy')}
            onClick={() => watchPod(target)}
          >
            {tr('kube.podLogsView.addToRealTimeLogs')}
          </button>
        )}
      </div>
      <div className="kube-panel-note" role="status">
        {logs.loading && tr('kube.podLogsView.readingLog')}
        {failed}
        {logs.data?.previousMissing && tr('kube.podLogsView.noPreviousInstanceAvailableDisplaying')}
        {logs.data?.truncated && tr('kube.podLogsView.logsAreTooLongOnly')}
        {!logs.loading &&
          !failed &&
          query &&
          tr('kube.podLogsView.lines', { value1: lines.length, total })}
      </div>
      {empty && (
        <p className="kube-tree-empty">
          {query
            ? tr('kube.podLogsView.noMatchingLinesFound')
            : tr('kube.podLogsView.noLogsAvailable')}
        </p>
      )}
      {!empty && (
        <pre
          ref={body}
          className="kube-log"
          tabIndex={0}
          aria-label={tr('kube.podLogsView.logs2')}
          onContextMenu={(event) => {
            if (!ask) return;
            const picked = pickedLines(event.currentTarget, '.kube-log-line', event.target);
            if (!picked.length) return;
            event.preventDefault();
            // The menu key gives no pointer position.
            const keyed = !event.clientX && !event.clientY;
            const source = `${target.namespace}/${target.name} ${container}`;
            setMenu({
              at: keyed ? anchorBelow(event.currentTarget) : { x: event.clientX, y: event.clientY },
              items: [
                {
                  label: tr('kube.useAgentAsk.askTheAgent'),
                  run: () => ask(logDraft({ context: kube.context, source, lines: picked })),
                },
              ],
            });
          }}
        >
          {lines.map((line, at) => (
            <span key={at} className={`kube-log-line ${levelOf(line, false)}`}>
              {line}
              {'\n'}
            </span>
          ))}
        </pre>
      )}
      {menu && (
        <ContextMenu
          label={tr('kube.podLogsView.logMenu')}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
    </div>
  );
}

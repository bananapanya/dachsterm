import { useLocalizedMemo, richText, tr } from '../../lib/i18n';
import { useMemo, useState, type Dispatch, type MouseEvent, type SetStateAction } from 'react';
import { ContextMenu, type MenuItem, type MenuRequest } from '../../components/ContextMenu';
import { useHandoff } from '../../lib/handoff';
import { apiRequestItems } from '../../components/apiRequestMenu';
import {
  backendPods,
  backendTarget,
  checkNotes,
  filterHostGroups,
  formatLatency,
  formatRate,
  formatShare,
  hostGroups,
  hostKeyword,
  serviceTarget,
  trafficNote,
  upstreamKeyword,
  type HostGroup,
  type HostRate,
  type IngressData,
  type PathRow,
} from './ingressModel';
import { useLocalCluster } from './localCluster';
import { stateNote, type SnapshotStore } from './polling';
import { statusMark } from './treeFormat';
import type { TreeTarget } from './treeReveal';
import './ingress.css';

const MAX_POD_ITEMS = 8;

const BACKEND_TEXT: Record<PathRow['rule']['backend'], string> = {
  ok: '',
  get noService() {
    return tr('kube.ingressView.noService');
  },
  get noReady() {
    return tr('kube.ingressView.preparing0');
  },
  get external() {
    return tr('kube.ingressView.external');
  },
  get unchecked() {
    return tr('kube.ingressView.unverified');
  },
};

const basisTitle = (rate: HostRate | null) =>
  rate?.basis === 'recent'
    ? tr('kube.ingressView.sinceLastQuery')
    : rate?.basis === 'total'
      ? tr('kube.ingressView.cumulativeSinceControllerStartup')
      : '';

function HostRow({
  group,
  onClick,
  onMenu,
}: {
  group: HostGroup;
  onClick: () => void;
  onMenu: (event: MouseEvent) => void;
}) {
  const { rate } = group;
  const title = basisTitle(rate);
  return (
    <button className="kube-ingress-row host" onClick={onClick} onContextMenu={onMenu}>
      <span className="kube-ingress-name">
        <span className={`kube-health ${group.health}`} aria-hidden="true">
          {statusMark[group.health]}
        </span>{' '}
        {group.label}
      </span>
      <span>{formatRate(rate?.perSecond ?? null)}</span>
      <span title={title}>{formatShare(rate?.ok ?? null)}</span>
      <span title={title}>{formatShare(rate?.clientError ?? null)}</span>
      <span title={title} className={rate?.serverError ? 'kube-ingress-bad' : ''}>
        {formatShare(rate?.serverError ?? null)}
      </span>
      <span title={title}>{formatLatency(rate?.latencyMs ?? null)}</span>
      <span className="kube-ingress-problem" title={group.problems.join(', ')}>
        {group.problems.join(', ')}
      </span>
    </button>
  );
}

function PathLine({
  row,
  onClick,
  onMenu,
}: {
  row: PathRow;
  onClick: () => void;
  onMenu: (event: MouseEvent) => void;
}) {
  const { rule } = row;
  const backend = rule.service
    ? `${rule.service}:${rule.port}`
    : tr('kube.ingressView.resourceBackend');
  const readiness =
    rule.backend === 'ok'
      ? tr('kube.ingressView.preparing', {
          readyEndpoints: rule.readyEndpoints,
          value2: rule.notReadyEndpoints
            ? tr('kube.ingressView.waiting', { notReadyEndpoints: rule.notReadyEndpoints })
            : '',
        })
      : BACKEND_TEXT[rule.backend];
  return (
    <button className="kube-ingress-row path" onClick={onClick} onContextMenu={onMenu}>
      <span className="kube-ingress-name" title={rule.pathType}>
        {rule.isDefault ? tr('kube.ingressView.defaultBackend') : rule.path || '/'}
      </span>
      <span className="kube-ingress-name" title={backend}>
        → {backend}
      </span>
      <span className={rule.backend === 'ok' ? '' : 'kube-ingress-bad'}>{readiness}</span>
      <span className="kube-ingress-name" title={`${row.namespace}/${row.ingress}`}>
        {row.namespace}/{row.ingress}
      </span>
      <span>{row.className || tr('kube.ingressView.noClass')}</span>
      <span className="kube-ingress-name" title={row.addresses.join(', ')}>
        {row.addresses.join(', ') || tr('kube.ingressView.noAddress')}
      </span>
      <span>{row.tls ? 'TLS' : ''}</span>
    </button>
  );
}

/** Configuration of every Ingress, and per-host traffic when ingress-nginx's metrics can be read. */
export function IngressView({
  session,
  data,
  store,
  filter,
  setFilter,
  reveal,
  searchController,
  openFlow,
}: {
  /** The saved session this cluster is reached through, where a service check starts from. */
  session: string;
  data: IngressData;
  store: SnapshotStore;
  filter: string;
  setFilter: Dispatch<SetStateAction<string>>;
  reveal: (target: TreeTarget) => void;
  searchController: (keyword: string) => void;
  openFlow: (rows: PathRow[]) => void;
}) {
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const handoff = useHandoff();
  const local = useLocalCluster();
  const groups = useLocalizedMemo(() => hostGroups(data), [data]);
  const shown = useMemo(
    () => filterHostGroups(groups, filter, problemsOnly),
    [groups, filter, problemsOnly],
  );

  const hasController = data.controllers.length > 0;
  // The default access log has no host in it, only the upstream name, so both are offered.
  const searchItems = (host: string, rows: PathRow[]): MenuItem[] => [
    {
      label: tr('kube.ingressView.controllerLogSearch', {
        value1: host || tr('kube.ingressView.noHost'),
      }),
      separated: true,
      disabled: !hasController || !host,
      run: () => searchController(hostKeyword(host)),
    },
    ...[...new Set(rows.filter((row) => row.rule.service).map(upstreamKeyword))]
      .slice(0, MAX_POD_ITEMS)
      .map((keyword) => ({
        label: tr('kube.ingressView.controllerLogSearch2', { keyword }),
        disabled: !hasController,
        run: () => searchController(keyword),
      })),
  ];

  const flowItem = (rows: PathRow[]): MenuItem => ({
    label: tr('kube.ingressView.realTimeRequestFlowView'),
    disabled: !rows.some((row) => row.rule.service),
    run: () => openFlow(rows),
  });

  // Checked from where the cluster is reached: the server, or this PC for a local kubeconfig.
  const serviceItems = (group: HostGroup): MenuItem[] => {
    const target = serviceTarget(group);
    const profileId = local ? null : session;
    const requests = apiRequestItems(handoff, target, profileId);
    if (!handoff.can('serviceCheck')) return requests;
    return [
      ...requests,
      {
        label: tr('tools.portOpenTool.viewViaServiceConnection'),
        disabled: !target,
        hint: target ? undefined : tr('kube.ingressView.noSingleHostToCheck'),
        run: () => target && handoff.send({ kind: 'serviceCheck', target, profileId }),
      },
    ];
  };

  const podItems = (row: PathRow): MenuItem[] =>
    backendPods(row, store)
      .slice(0, MAX_POD_ITEMS)
      .map((pod) => ({
        label: tr('kube.ingressView.goToPod', { name: pod.name }),
        run: () => reveal({ type: 'pod', namespace: pod.namespace, name: pod.name }),
      }));

  const openMenu = (event: MouseEvent, items: MenuItem[]) => {
    event.preventDefault();
    setMenu({ at: { x: event.clientX, y: event.clientY }, items });
  };

  const troubled = (group: HostGroup) =>
    group.paths.find((row) => row.problems.length) ?? group.paths[0];
  const notes = checkNotes(data);
  const note = trafficNote(data);
  const failure = data.state && data.state.kind !== 'ready' ? stateNote(data.state) : '';

  if (data.ingresses === null)
    return (
      <div className="kube-ingress" role="tabpanel" aria-label={tr('kube.ingressView.ingress')}>
        <p className="kube-tree-empty">{failure || tr('kube.ingressView.loading')}</p>
      </div>
    );
  return (
    <div className="kube-ingress" role="tabpanel" aria-label={tr('kube.ingressView.ingress')}>
      <div className="kube-ingress-tools">
        <input
          type="search"
          aria-label={tr('kube.ingressView.ingressFilter')}
          placeholder={tr('kube.ingressView.hostPathBackendFilter')}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
        <label>
          <input
            type="checkbox"
            checked={problemsOnly}
            onChange={(event) => setProblemsOnly(event.target.checked)}
          />
          {tr('kube.ingressView.onlyIssues')}
        </label>
        {failure && (
          <span className="kube-ingress-stale">
            {richText('kube.ingressView.lastReceivedData', { failure })}
          </span>
        )}
      </div>
      {note && (
        <p className="kube-ingress-note" role="status">
          {note}
        </p>
      )}
      {notes.map((text) => (
        <p key={text} className="kube-ingress-note">
          {text}
        </p>
      ))}
      {shown.length === 0 ? (
        <p className="kube-tree-empty">
          {groups.length
            ? tr('kube.ingressView.noItemsMatchTheCriteria')
            : tr('kube.ingressView.noIngressFound')}
        </p>
      ) : (
        <div className="kube-ingress-table">
          <div className="kube-ingress-row host head" aria-hidden="true">
            <span>{tr('common.host')}</span>
            <span>{tr('kube.ingressView.requestsS')}</span>
            <span>2xx</span>
            <span>4xx</span>
            <span>5xx</span>
            <span>{tr('kube.ingressView.averageLatency')}</span>
            <span>{tr('kube.ingressView.issue')}</span>
          </div>
          <ul className="kube-ingress-list" aria-label={tr('common.host')}>
            {shown.map((group) => (
              <li key={group.label}>
                <HostRow
                  group={group}
                  onClick={() => reveal(backendTarget(troubled(group), store))}
                  onMenu={(event) =>
                    openMenu(event, [
                      flowItem(group.paths),
                      ...podItems(troubled(group)),
                      ...serviceItems(group),
                      ...searchItems(group.host, group.paths),
                    ])
                  }
                />
                {group.paths.some((row) => row.rule.service) && (
                  <button
                    className="kube-ingress-flow"
                    title={tr('kube.ingressView.viewControllerLogsAndBackend')}
                    onClick={() => openFlow(group.paths)}
                  >
                    {tr('kube.ingressView.requestFlow')}
                  </button>
                )}
                <ul>
                  {group.paths.map((row) => (
                    <li key={row.key}>
                      <PathLine
                        row={row}
                        onClick={() => reveal(backendTarget(row, store))}
                        onMenu={(event) =>
                          openMenu(event, [
                            flowItem([row]),
                            ...podItems(row),
                            ...searchItems(group.host, [row]),
                          ])
                        }
                      />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
      {menu && (
        <ContextMenu
          label={tr('kube.ingressView.ingressMenu')}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
    </div>
  );
}

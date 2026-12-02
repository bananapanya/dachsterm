import { tr } from '../../lib/i18n';
import { useMemo, useState } from 'react';
import type { IngressController } from './ingressTypes';
import { scopeEntry, type BoardEntry, type BoardScope } from './logBoardModel';
import { scopeOptions, type ScopeKind } from './logSearchModel';
import { lineMatcher } from './podPanel';
import type { KubePod, KubeService } from './snapshotTypes';

const LIST_LIMIT = 40;

type Group = { label: string; scopes: BoardScope[] };

const of = (kind: ScopeKind, pods: KubePod[], services: KubeService[]): BoardScope[] =>
  scopeOptions(kind, pods, services).map((value) => ({ kind, value }));

/** Everything a board can follow, in the order people look for it. */
function groupsOf(pods: KubePod[], services: KubeService[], controllers: IngressController[]) {
  const nodes = [...new Set(pods.map((pod) => pod.node).filter(Boolean))].sort();
  const groups: Group[] = [
    {
      label: tr('kube.logBoardPicker.ingress'),
      scopes: controllers.length ? [{ kind: 'controller', value: '' }] : [],
    },
    { label: tr('kube.logBoardPicker.service'), scopes: of('service', pods, services) },
    { label: tr('kube.logBoardPicker.workload'), scopes: of('workload', pods, services) },
    {
      label: tr('kube.logBoardPicker.node'),
      scopes: nodes.map((value) => ({ kind: 'node', value })),
    },
    { label: tr('kube.logBoardPicker.pod'), scopes: of('pod', pods, services) },
  ];
  return groups.filter((group) => group.scopes.length > 0);
}

export function LogBoardPicker({
  pods,
  services,
  controllers,
  chosen,
  add,
}: {
  pods: KubePod[];
  services: KubeService[];
  controllers: IngressController[];
  chosen: BoardEntry[];
  add: (entry: BoardEntry) => void;
}) {
  const [query, setQuery] = useState('');
  const groups = useMemo(
    () => groupsOf(pods, services, controllers),
    [pods, services, controllers],
  );
  const matches = lineMatcher(query);
  const visible = groups
    .map((group) => ({
      ...group,
      scopes: group.scopes
        .filter((scope) => !matches || matches(`${scope.kind} ${scope.value}`))
        .slice(0, LIST_LIMIT),
    }))
    .filter((group) => group.scopes.length > 0);
  return (
    <div className="kube-board-picker">
      <input
        type="search"
        autoFocus
        aria-label={tr('kube.logBoardPicker.findingTargetToFollow')}
        placeholder={tr('kube.logBoardPicker.serviceNodePodNames')}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="kube-board-picker-list">
        {visible.length === 0 && (
          <p className="kube-board-hint">{tr('kube.logBoardPicker.noMatchingTargetsFound')}</p>
        )}
        {visible.map((group) => (
          <section key={group.label} aria-label={group.label}>
            <h4>{group.label}</h4>
            {group.scopes.map((scope) => {
              const entry = scopeEntry(scope);
              const added = chosen.some((item) => item.id === entry.id);
              return (
                <button key={entry.id} disabled={added} onClick={() => add(entry)}>
                  <span>{scope.value || entry.label}</span>
                  {added && <small>{tr('kube.logBoardPicker.added')}</small>}
                </button>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}

import { getLocale } from '../../lib/i18n';
import { richText, tr } from '../../lib/i18n';
import { ItemRow } from './DashboardRows';
import type { Change } from './history';
import { MAX_CHANGES } from './history';
import { Mark } from './KubeDashboard';
import type { TreeTarget } from './treeReveal';
import './kubeIssues.css';

const kindLabels: Record<Change['kind'], string> = {
  get node() {
    return tr('kube.kubeChanges.node');
  },
  get restart() {
    return tr('kube.kubeChanges.restart');
  },
  get broke() {
    return tr('kube.kubeChanges.failure');
  },
  get recovered() {
    return tr('kube.kubeChanges.recovery');
  },
  get gone() {
    return tr('kube.kubeChanges.disappeared');
  },
};

const clock = (at: number) =>
  new Date(at).toLocaleTimeString(getLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

/** What changed between snapshots, newest first. */
export function KubeChanges({
  changes,
  reveal,
}: {
  changes: Change[];
  reveal: (target: TreeTarget) => void;
}) {
  return (
    <div className="kube-dash">
      <p className="kube-dash-note">
        {richText('kube.kubeChanges.storesUpToChangesSince', { MAX_CHANGES })}
      </p>
      {changes.length === 0 ? (
        <p className="kube-dash-empty">{tr('kube.kubeChanges.noChangesYet')}</p>
      ) : (
        <ul className="kube-dash-list">
          {changes.map((change) => (
            <li key={change.id}>
              <ItemRow target={change.target} reveal={reveal} className="change">
                <time>{clock(change.at)}</time>
                <Mark health={change.health} />
                <span>{kindLabels[change.kind]}</span>
                <span title={change.object}>{change.object}</span>
                <span className="kube-dash-reason" title={change.detail}>
                  {change.detail}
                </span>
              </ItemRow>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

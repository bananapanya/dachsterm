import { tr } from '../../lib/i18n';
import type { KubeNode } from './snapshotTypes';
import type { PodList, PodRow } from './objectTypes';
import { podRowHealth, podRowStatus, requestTotals, requestedOf } from './objectPanel';
import { formatTime } from './podPanel';
import { statusMark } from './treeFormat';

/** The pods a workload owns or a node runs. A name opens that pod's own panel. */
export function ObjectPodsView({
  list,
  forNode,
  node,
  openPod,
}: {
  list: PodList;
  forNode: boolean;
  /** The polled node, for what its pods' requests take of it. */
  node: KubeNode | null;
  openPod: (row: PodRow) => void;
}) {
  const { items } = list;
  const requests = requestTotals(items);
  return (
    <div className="kube-info">
      {forNode && (
        <dl className="kube-facts kube-object-summary">
          <dt>CPU</dt>
          <dd>{requestedOf('cpu', requests.cpu, node?.cpuAllocatable ?? null)}</dd>
          <dt>{tr('kube.podInfoViews.memory')}</dt>
          <dd>{requestedOf('bytes', requests.memory, node?.memoryAllocatable ?? null)}</dd>
        </dl>
      )}
      {list.namespaceOnly && (
        <p className="kube-panel-note">
          {tr('kube.objectInfoViews.namespaceOnly', { namespace: list.namespaceOnly })}
        </p>
      )}
      {list.truncated && (
        <p className="kube-panel-note">
          {tr('kube.objectInfoViews.firstPodsOnly', { count: items.length })}
        </p>
      )}
      {items.length === 0 && <p className="kube-panel-note">{tr('kube.objectInfoViews.noPods')}</p>}
      {items.length > 0 && (
        <table className="kube-table">
          <thead>
            <tr>
              <th>{tr('common.name')}</th>
              <th>{tr('kube.podInfoViews.status')}</th>
              <th>{tr('kube.kubeTree.ready')}</th>
              <th>{tr('kube.podInfoViews.restart')}</th>
              <th>{forNode ? 'Namespace' : tr('kube.podInfoViews.node')}</th>
              <th>{tr('kube.podInfoViews.createdAt')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((row) => {
              const health = podRowHealth(row);
              return (
                <tr key={`${row.namespace}/${row.name}`}>
                  <td>
                    <button
                      className="kube-object-link"
                      title={tr('kube.objectInfoViews.openPod', { name: row.name })}
                      onClick={() => openPod(row)}
                    >
                      {row.name}
                    </button>
                  </td>
                  <td className={`kube-health ${health}`}>
                    <span aria-hidden="true">{statusMark[health]} </span>
                    {podRowStatus(row)}
                  </td>
                  <td>{`${row.ready}/${row.total}`}</td>
                  <td>{row.restarts}</td>
                  <td>{forNode ? row.namespace : row.node}</td>
                  <td>{formatTime(row.created)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

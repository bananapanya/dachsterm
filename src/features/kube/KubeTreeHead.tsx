import { tr } from '../../lib/i18n';
import type { SortColumn, TreeSort } from './tree';

/** The tree's column titles. A click sorts by that column, and again turns the order around. */
export function KubeTreeHead({
  sort,
  metrics,
  setSort,
}: {
  sort: TreeSort;
  metrics: boolean;
  setSort: (column: SortColumn) => void;
}) {
  const column = (id: SortColumn, title: string) => (
    <span className="kube-tree-sort" onClick={() => setSort(id)}>
      {title}
      {sort.column === id && (sort.descending ? ' ↓' : ' ↑')}
    </span>
  );
  return (
    <div className="kube-tree-row kube-tree-head" aria-hidden="true">
      {column('name', tr('common.name'))}
      {column('status', tr('kube.kubeTree.status'))}
      {column('ready', tr('kube.kubeTree.ready'))}
      {column('restarts', tr('kube.kubeTree.restart'))}
      {column('cpu', metrics ? 'CPU' : tr('kube.kubeTree.cpuRequestLimit'))}
      {column(
        'memory',
        metrics ? tr('kube.kubeTree.memory') : tr('kube.kubeTree.memoryRequestLimit'),
      )}
      {column('node', tr('kube.kubeTree.node'))}
      <span>{tr('kube.kubeTree.worker')}</span>
      {column('age', tr('kube.kubeTree.age'))}
    </div>
  );
}

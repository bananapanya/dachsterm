import { tr } from '../../lib/i18n';
import { Icon } from '../../components/Icon';

/** The top line of the panel beside the tree, the same for a pod, a workload and a node. */
export function KubePanelHead({
  name,
  kind,
  namespace,
  refresh,
  expanded,
  toggleExpanded,
  close,
}: {
  name: string;
  /** `Deployment`, `Node`: absent for a pod, whose panel is the usual one. */
  kind?: string;
  namespace: string;
  refresh: () => void;
  expanded: boolean;
  toggleExpanded?: () => void;
  close: () => void;
}) {
  return (
    <div className="kube-panel-head">
      {kind && <span className="kube-panel-kind">{kind}</span>}
      <strong title={name}>{name}</strong>
      <span className="kube-panel-namespace">{namespace}</span>
      <button aria-label={tr('common.refresh')} title={tr('common.refresh')} onClick={refresh}>
        <Icon name="refresh" size={14} />
      </button>
      {toggleExpanded && (
        <button
          aria-label={
            expanded
              ? tr('kube.kubePodPanel.panelOriginalSize')
              : tr('kube.kubePodPanel.panelZoomedView')
          }
          title={expanded ? tr('kube.kubePodPanel.originalSize') : tr('kube.kubePodPanel.zoomView')}
          onClick={toggleExpanded}
        >
          <Icon name={expanded ? 'collapse' : 'expand'} size={14} />
        </button>
      )}
      <button
        aria-label={tr('kube.kubePodPanel.closePanel')}
        title={tr('kube.kubePodPanel.closeEsc')}
        onClick={close}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

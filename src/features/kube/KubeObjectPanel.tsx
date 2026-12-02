import { tr } from '../../lib/i18n';
import { useState, type CSSProperties, type KeyboardEvent } from 'react';
import type { KubeSettings } from '../../lib/ipc';
import { EventList, YamlText } from './DetailParts';
import { KubePanelHead } from './KubePanelHead';
import { NodeOverviewView, WorkloadOverviewView } from './ObjectInfoViews';
import { ObjectPodsView } from './ObjectPodsView';
import {
  kindLabel,
  objectPanelTabs,
  type ObjectPanelTab,
  type ObjectPanelTarget,
} from './objectPanel';
import type { PodRow } from './objectTypes';
import type { SnapshotStore } from './polling';
import { detailNote, readObjectDetail, useKubeRead } from './useKubeRead';
import './kubePanel.css';
import './kubeObject.css';

/** The panel beside the tree for a workload or a node. It opens and closes like a pod's. */
export function KubeObjectPanel({
  connectionId,
  kube,
  target,
  store,
  setTab,
  close,
  openPod,
  style,
  expanded = false,
  toggleExpanded,
}: {
  connectionId: string;
  kube: KubeSettings;
  target: ObjectPanelTarget;
  store: SnapshotStore;
  setTab: (tab: ObjectPanelTab) => void;
  close: () => void;
  openPod: (row: PodRow) => void;
  style?: CSSProperties;
  expanded?: boolean;
  toggleExpanded?: () => void;
}) {
  const [tick, setTick] = useState(0);
  const { kind, namespace, name, tab } = target;
  const read = useKubeRead(
    () => readObjectDetail(connectionId, kube, { kind, namespace, name }, tab),
    `${kind}/${namespace}/${name}/${tab}/${tick}`,
  );
  const data = read.data?.data ?? null;
  // The shared sentence for `notFound` speaks of a pod.
  const note =
    read.data?.state.kind === 'notFound'
      ? tr('kube.kubeObjectPanel.notFound', { object: `${kindLabel[kind]}/${name}` })
      : detailNote(read.data, read.error);
  const node =
    kind === 'node' ? (store.nodes.data?.find((item) => item.name === name) ?? null) : null;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.code !== 'Escape') return;
    event.preventDefault();
    close();
  };
  return (
    <section
      className="kube-panel"
      style={style}
      aria-label={tr('kube.kubePodPanel.details', { name })}
      onKeyDown={onKeyDown}
    >
      <KubePanelHead
        name={name}
        kind={kindLabel[kind]}
        namespace={namespace}
        refresh={() => setTick((n) => n + 1)}
        expanded={expanded}
        toggleExpanded={toggleExpanded}
        close={close}
      />
      <div
        className="kube-panel-tabs"
        role="tablist"
        aria-label={
          kind === 'node'
            ? tr('kube.kubeObjectPanel.nodeDetails')
            : tr('kube.kubeObjectPanel.workloadDetails')
        }
      >
        {objectPanelTabs.map(({ id, label }) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="kube-panel-body" role="tabpanel">
        {tab === 'events' && (
          <EventList
            items={data?.kind === 'events' ? data.items : []}
            loading={read.loading}
            note={note}
          />
        )}
        {tab === 'yaml' && (
          <YamlText
            text={data?.kind === 'yaml' ? data.text : ''}
            loading={read.loading}
            note={note}
          />
        )}
        {(tab === 'overview' || tab === 'pods') && read.loading && (
          <p className="kube-panel-note">{tr('kube.kubeObjectPanel.reading')}</p>
        )}
        {(tab === 'overview' || tab === 'pods') && note && (
          <p className="kube-panel-note">{note}</p>
        )}
        {data?.kind === 'workload' && tab === 'overview' && (
          <WorkloadOverviewView overview={data} />
        )}
        {data?.kind === 'node' && tab === 'overview' && <NodeOverviewView overview={data} />}
        {data?.kind === 'pods' && tab === 'pods' && (
          <ObjectPodsView list={data} forNode={kind === 'node'} node={node} openPod={openPod} />
        )}
      </div>
    </section>
  );
}
